import { stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { BROWSER_HEADERS, httpGet } from '../../engines/http.js';
import { runProcess } from '../../engines/process.js';
import { probeVideo } from '../../engines/ffmpeg.js';
import { DownloadError, DownloadTimeoutError, MediaTooLargeError, NoMediaError } from '../../errors/index.js';
import { checkRedirect } from '../../services/linkResolver.js';
import { downloadImages, prepareFile } from './media.js';
import { addNote, note } from '../../i18n/index.js';

const MAX_PAGE_BYTES = 8 * 1024 * 1024;
const MAX_GIF_BYTES = 20 * 1024 * 1024;

/** HTTPS URL on one of `hosts` (or a subdomain of one): the SSRF guard for media URLs read from pages. */
export function hostAllowed(raw, hosts) {
  try {
    const u = new URL(raw);
    return (
      u.protocol === 'https:' && !u.port && !u.username && hosts.some((d) => u.hostname === d || u.hostname.endsWith(`.${d}`))
    );
  } catch {
    return false;
  }
}

/**
 * Load a public page as a logged-out browser would. Redirects are followed only when they
 * stay on the same platform (each hop is checked). Returns { html, url }.
 * 404/410 -> "not found"; a redirect to a login page -> private (from checkRedirect).
 */
export async function fetchPage(url, { platform, get = httpGet, maxHops = 4, headers = BROWSER_HEADERS } = {}) {
  let current = url;
  for (let hop = 0; hop <= maxHops; hop++) {
    let res;
    try {
      res = await get(current, { maxBytes: MAX_PAGE_BYTES, headers });
    } catch (err) {
      if (err.timedOut) throw new DownloadTimeoutError();
      throw new DownloadError('page request failed', { cause: err });
    }
    if (res.status >= 300 && res.status < 400 && res.location) {
      current = checkRedirect(res.location, current, platform).url;
      continue;
    }
    if (res.status === 404 || res.status === 410) throw new NoMediaError('error.notFound');
    if (res.status === 429) throw new DownloadError('upstream rate limited', { upstream: 429 });
    if (res.status !== 200) throw new DownloadError(`page request failed: HTTP ${res.status}`);
    return { html: res.body.toString('utf8'), url: current };
  }
  throw new DownloadError('too many redirects');
}

/** Turn an animated GIF into a small looping MP4 (Telegram shows it as a GIF). */
export async function gifToMp4(input, output, { ffmpegPath = 'ffmpeg', timeoutMs = 60_000 } = {}) {
  await runProcess(
    ffmpegPath,
    [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
      '-i', input,
      '-movflags', '+faststart', '-pix_fmt', 'yuv420p', '-an',
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
      output,
    ],
    { timeoutMs },
  );
}

/** Download one file to `file`. Too large -> MediaTooLargeError; timeouts are typed. Returns the response. */
async function fetchTo(url, file, { get, headers, maxBytes, isAllowed }) {
  let current = url;
  for (let hop = 0; hop <= 3; hop++) {
    // Every hop (CDNs redirect between their servers) must stay on the platform's media hosts.
    if (!isAllowed(current)) throw new DownloadError('media url not allowed');
    let res;
    try {
      res = await get(current, { maxBytes, timeoutMs: 30_000, deadlineMs: 10 * 60_000, headers: { 'User-Agent': BROWSER_HEADERS['User-Agent'], ...headers } });
    } catch (err) {
      if (err.timedOut) throw new DownloadTimeoutError();
      if (err.tooLarge) throw new MediaTooLargeError(maxBytes);
      throw new DownloadError('media download failed', { cause: err });
    }
    if (res.status >= 300 && res.status < 400 && res.location) {
      current = new URL(res.location, current).toString();
      continue;
    }
    if (res.status !== 200 || res.body.length === 0) throw new DownloadError(`media download failed: HTTP ${res.status}`);
    await writeFile(file, res.body);
    return res;
  }
  throw new DownloadError('too many redirects');
}

/**
 * A video file from a direct URL (mp4). `fallbacks` are smaller versions tried when the
 * first is over the size limit. The result is made Telegram-ready (H.264, size checked).
 */
export async function downloadDirectVideo(entry, dir, config, { get = httpGet, headers = {}, isAllowed, name }) {
  const urls = [entry.url, ...(entry.fallbacks ?? [])];
  let lastError;
  for (const [i, url] of urls.entries()) {
    const file = path.join(dir, `${name}-${i}.mp4`);
    try {
      await fetchTo(url, file, { get, headers, isAllowed, maxBytes: config.maxFileSizeBytes });
      const item = await prepareFile(file, dir, config);
      if (!item) throw new DownloadError('not a video');
      return { ...item, ...(i > 0 && { smaller: true }) };
    } catch (err) {
      if (!(err instanceof MediaTooLargeError)) throw err;
      lastError = err;
    }
  }
  throw lastError;
}

/** An animated GIF from a direct URL, sent as a Telegram animation (MP4 that loops). */
export async function downloadGif(entry, dir, config, { get = httpGet, headers = {}, isAllowed, name }) {
  const gif = path.join(dir, `${name}.gif`);
  const mp4 = path.join(dir, `${name}.mp4`);
  await fetchTo(entry.url, gif, { get, headers, isAllowed, maxBytes: MAX_GIF_BYTES });
  try {
    await gifToMp4(gif, mp4, { ffmpegPath: config.ffmpegPath, timeoutMs: config.downloadTimeoutMs });
  } catch (err) {
    if (err.timedOut) throw new DownloadTimeoutError();
    throw new DownloadError('gif convert failed', { cause: err });
  }
  const info = await probeVideo(mp4, { ffprobePath: config.ffprobePath });
  const { size } = await stat(mp4);
  if (size > config.maxFileSizeBytes) throw new MediaTooLargeError(config.maxFileSizeBytes);
  return { type: 'video', animation: true, path: mp4, size, width: info?.width, height: info?.height, duration: info?.duration };
}

/**
 * Download a post's media in order: entries are { type: 'photo' | 'video' | 'gif', url, fallbacks?, animation? }.
 * One failed item is skipped (with an "N of M items" note); the post fails only when nothing
 * could be downloaded, or on a timeout. `total`: how many items the post really has (some
 * sites show only the first few to logged-out visitors).
 */
export async function downloadMediaList(entries, dir, config, { get = httpGet, headers = {}, isAllowed, total = entries.length }) {
  const results = new Array(entries.length).fill(null);
  let firstError = null;
  const keep = (err) => {
    if (err instanceof DownloadTimeoutError) throw err;
    firstError ??= err;
  };

  const photos = entries.map((e, key) => ({ ...e, key })).filter((e) => e.type === 'photo');
  if (photos.length > 0) {
    try {
      const got = await downloadImages(photos, dir, { isAllowed, get, headers, ffmpegPath: config.ffmpegPath });
      for (const item of got) results[item.key] = item;
    } catch (err) {
      keep(err);
    }
  }
  for (const [key, entry] of entries.entries()) {
    if (entry.type === 'photo') continue;
    const opts = { get, headers, isAllowed, name: `${entry.type}-${String(key + 1).padStart(2, '0')}` };
    try {
      const item = entry.type === 'gif' ? await downloadGif(entry, dir, config, opts) : await downloadDirectVideo(entry, dir, config, opts);
      // animation: a GIF the site already made into an MP4 (sent so it loops like a GIF)
      results[key] = entry.animation ? { ...item, animation: true } : item;
    } catch (err) {
      keep(err);
    }
  }

  const items = results.filter(Boolean).map(({ key, ...item }) => item);
  if (items.length === 0) throw firstError ?? new NoMediaError();
  if (total > items.length) {
    const allPhotos = entries.every((e) => e.type === 'photo');
    addNote(items, note(allPhotos ? 'note.someOfPhotos' : 'note.someOfItems', { n: items.length, total }));
  }
  return items;
}
