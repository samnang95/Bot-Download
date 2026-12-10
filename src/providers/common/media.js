import { readdir, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildDownloadArgs, parseDescription, parseOutputFiles, parseTitle, runYtDlp } from '../../engines/ytdlp.js';
import { probeVideo, transcodeToH264, convertToJpeg } from '../../engines/ffmpeg.js';
import { httpGet } from '../../engines/http.js';
import { DownloadError, DownloadTimeoutError, MediaTooLargeError } from '../../errors/index.js';
import { mkdir } from 'node:fs/promises';
import { mapLimit } from '../../utils/mapLimit.js';
import { note } from '../../i18n/index.js';

const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv']);
const PHOTO_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024; // Telegram's sendPhoto limit
const IMAGE_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const CONCURRENCY = 4;

/**
 * Download with yt-dlp into dir and prepare every file for Telegram.
 * Returns { items, stdout, description, title } (items may be empty, e.g. audio-only results).
 * opts: extractors (required), sort, writePages, cwd, maxItems, skipNoFormats, noPlaylist.
 */
export async function downloadWithYtDlp(
  url,
  dir,
  config,
  { extractors, sort, writePages = false, cwd, maxItems, skipNoFormats, noPlaylist, directOnly } = {},
) {
  const { stdout, tooLarge } = await runYtDlp(
    buildDownloadArgs(url, {
      outDir: dir,
      maxBytes: config.maxFileSizeBytes,
      extractors,
      sort,
      writePages,
      maxItems,
      skipNoFormats,
      noPlaylist,
      directOnly,
    }),
    { binary: config.ytdlpPath, timeoutMs: config.downloadTimeoutMs, maxBytes: config.maxFileSizeBytes, cwd, allowNoFormats: skipNoFormats },
  );
  let skipped = tooLarge ?? null;
  const items = [];
  for (const file of await outputFiles(stdout, dir)) {
    try {
      const item = await prepareFile(file, dir, config);
      if (item) items.push(item);
    } catch (err) {
      // Multi-item post: one file over the limit (some downloads can't be size-checked
      // up front) is skipped and the others are still sent.
      if (!(skipNoFormats && err instanceof MediaTooLargeError)) throw err;
      skipped = err;
    }
  }
  // Nothing fit: too large (the caller may try a smaller version).
  if (skipped && items.length === 0) throw skipped;
  return { items, stdout, description: parseDescription(stdout), title: parseTitle(stdout), skippedTooLarge: Boolean(skipped) };
}

/**
 * Files yt-dlp produced: the paths it printed, plus finished media files in dir (dir is used
 * by this one run only). The folder listing matters when the output was long and its start was cut.
 */
export async function outputFiles(stdout, dir) {
  const files = parseOutputFiles(stdout, dir);
  const names = await readdir(dir).catch(() => []);
  for (const name of names.sort()) {
    const ext = path.extname(name).toLowerCase();
    // skip unfinished downloads, per-format parts (name.f123.mp4) and merge temp files (name.temp.mp4)
    if (!VIDEO_EXT.has(ext) || /\.(?:f[\w-]+|temp)\.\w+$/.test(name)) continue;
    const full = path.join(dir, name);
    if (!files.includes(full)) files.push(full);
  }
  return files;
}

/** Make a downloaded file ready for Telegram: H.264 video, known size/dimensions, under the limit. */
export async function prepareFile(file, dir, config) {
  const ext = path.extname(file).toLowerCase();
  const exists = await stat(file).catch(() => null);
  if (!exists || exists.size === 0) return null;

  if (PHOTO_EXT.has(ext)) return checkSize({ type: 'photo', path: file, size: exists.size }, config.maxFileSizeBytes);
  if (!VIDEO_EXT.has(ext)) return null; // e.g. audio-only

  const tools = { ffprobePath: config.ffprobePath };
  let info = await probeVideo(file, tools);
  if (!info) return null;
  // The downloaded quality (short side, e.g. 720 for 1280x720), before any re-encoding shrinks it.
  const sourceRes = Math.min(info.width || Infinity, info.height || Infinity);

  let finalPath = file;
  if (info.codec !== 'h264' || ext !== '.mp4') {
    finalPath = path.join(dir, `${path.basename(file, ext)}.h264.mp4`);
    // Cap the bitrate from the duration so the re-encoded file still fits the size limit.
    const maxKbps = info.duration > 0 ? bitrateCap(info.duration, config.maxFileSizeBytes) : undefined;
    await transcodeToH264(file, finalPath, { ffmpegPath: config.ffmpegPath, timeoutMs: config.downloadTimeoutMs, maxKbps });
    info = (await probeVideo(finalPath, tools)) ?? info;
  }

  const { size } = await stat(finalPath);
  const item = { type: 'video', path: finalPath, size, width: info.width, height: info.height, duration: info.duration };
  if (Number.isFinite(sourceRes)) item.sourceRes = sourceRes;
  try {
    return checkSize(item, config.maxFileSizeBytes);
  } catch (err) {
    err.duration = info.duration; // lets the caller pick a bitrate that fits
    throw err;
  }
}

export function checkSize(item, maxBytes) {
  // Defense in depth: sites often don't report sizes up front.
  if (item.size > maxBytes) throw new MediaTooLargeError(maxBytes);
  return item;
}

/**
 * Download images into dir, 4 at a time, keeping order.
 * images: [{ url }]. isAllowed(url) is the SSRF guard: URLs come from page content.
 * WebP is converted to JPEG (Telegram photos expect JPEG/PNG).
 * One failed image is skipped (the caller reports "N of M photos"); the job fails only if
 * no image could be downloaded, or when the time budget runs out.
 * Returns [{ type: 'photo', path, size }] (plus the image's `key`, if it had one).
 */
export async function downloadImages(images, dir, { isAllowed, get = httpGet, headers = {}, ffmpegPath = 'ffmpeg', prefix = 'photo' }) {
  let lastError = null;
  const results = await mapLimit(images, CONCURRENCY, async (image, i) => {
    if (!isAllowed(image.url)) return null;
    let res;
    try {
      res = await get(image.url, { maxBytes: MAX_PHOTO_BYTES, headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'image/*', ...headers } });
    } catch (err) {
      if (err instanceof DownloadTimeoutError || err.timedOut) throw new DownloadTimeoutError();
      lastError = err.tooLarge ? new MediaTooLargeError(MAX_PHOTO_BYTES) : new DownloadError('image download failed', { cause: err });
      return null; // skip this image, keep the others
    }
    const ext = IMAGE_TYPES[(res.contentType ?? '').split(';')[0].trim()];
    if (res.status !== 200 || !ext || res.body.length === 0) return null;

    const base = path.join(dir, `${prefix}-${String(i + 1).padStart(2, '0')}`);
    const done = (item) => (image.key === undefined ? item : { ...item, key: image.key });
    await writeFile(base + ext, res.body);
    if (ext !== '.webp') return done({ type: 'photo', path: base + ext, size: res.body.length });

    try {
      await convertToJpeg(base + ext, `${base}.jpg`, { ffmpegPath });
      await unlink(base + ext).catch(() => {});
      const { size } = await stat(`${base}.jpg`);
      return done({ type: 'photo', path: `${base}.jpg`, size });
    } catch {
      // Conversion failed: send the WebP as is (Telegram usually accepts it).
      return done({ type: 'photo', path: base + ext, size: res.body.length });
    }
  });
  const items = results.filter(Boolean);
  if (items.length === 0 && lastError) throw lastError;
  return items;
}

/** Video heights users can choose, best first. */
export const QUALITY_LEVELS = [1080, 720, 480, 360];
const AUDIO_KBPS = 160; // room left for the audio track

/**
 * yt-dlp -S sort: best up to `height`, preferring H.264/AAC (Telegram plays it without
 * re-encoding) and stereo audio (surround tracks are several times bigger). capKbps: prefer the best video bitrate at or under it (used to fit a size limit).
 */
export const videoSort = (height, capKbps) =>
  [`res:${height}`, capKbps && `tbr:${capKbps}`, 'vcodec:h264', 'acodec:aac', 'channels:2', 'ext:mp4:m4a'].filter(Boolean).join(',');

/** Highest video bitrate (kbps) that keeps a video of `duration` seconds under maxBytes (with 10% margin). */
export function bitrateCap(duration, maxBytes) {
  return Math.max(100, Math.floor((maxBytes * 8 * 0.9) / duration / 1000) - AUDIO_KBPS);
}

/**
 * Download a video at the requested max height. If it is over Telegram's size limit, try
 * smaller versions instead of failing:
 *  1. the same height at a lower bitrate that fits (bitrate cap from the video's duration)
 *  2. then lower heights (720p -> 480p -> 360p), still with the cap
 * Sites like Facebook offer several bitrates at the same resolution, so step 1 often keeps
 * the resolution. Each attempt uses its own subfolder, so failed attempts never mix files.
 * Returns { items, description, height, reduced } where reduced = a smaller version was sent.
 */
export async function downloadVideoAdaptive(
  url,
  dir,
  config,
  { maxHeight = config.maxVideoHeight ?? 720, sortFor = videoSort, download = downloadWithYtDlp, ...opts },
) {
  const ladder = QUALITY_LEVELS.filter((h) => h <= maxHeight);
  if (ladder.length === 0) ladder.push(QUALITY_LEVELS.at(-1));

  let cap = null;
  let attempt = 0;
  let lastError;
  for (let i = 0; i < ladder.length; i++) {
    const height = ladder[i];
    const attemptDir = path.join(dir, `a${attempt++}-${height}`);
    await mkdir(attemptDir, { recursive: true });
    try {
      const result = await download(url, attemptDir, config, { ...opts, sort: sortFor(height, cap) });
      return { ...result, height, reduced: attempt > 1 };
    } catch (err) {
      if (!(err instanceof MediaTooLargeError)) throw err;
      lastError = err;
      await rm(attemptDir, { recursive: true, force: true }); // free the disk before the next try
      if (cap === null && err.duration > 0) {
        cap = bitrateCap(err.duration, config.maxFileSizeBytes);
        i--; // retry this height at the capped bitrate before going lower
      }
    }
  }
  throw lastError;
}

/** Caption note when a smaller version was sent (translated when the caption is built). */
export const reducedNote = (height, maxBytes) => note('note.reduced', { height, mb: Math.round(maxBytes / (1024 * 1024)) });
