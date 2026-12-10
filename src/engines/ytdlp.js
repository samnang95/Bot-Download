import path from 'node:path';
import { runProcess } from './process.js';
import {
  DownloadError,
  DownloadTimeoutError,
  LiveStreamError,
  MediaTooLargeError,
  NoMediaError,
  PrivateContentError,
  RegionBlockedError,
  UnsupportedUrlError,
} from '../errors/index.js';

export { childEnv } from './process.js';

const FILE_MARKER = 'TBOT_FILE:';
const DESC_MARKER = 'TBOT_DESC:';
const TITLE_MARKER = 'TBOT_TITLE:';
const DIMS_MARKER = 'TBOT_DIMS:';
const DURATION_MARKER = 'TBOT_DUR:';
const ARTIST_MARKER = 'TBOT_ARTIST:';

/**
 * Build yt-dlp arguments for downloading one URL into outDir.
 * - The URL comes after `--`, so a value starting with "-" can never be read as an option.
 * - Only the given extractors may run (no "generic" extractor that follows redirects anywhere).
 */
export const DEFAULT_SORT = 'res:720,vcodec:h264,acodec:aac,ext:mp4:m4a';

/**
 * sort: yt-dlp -S format sort (default: best up to 720p, preferring H.264).
 * writePages: also save the web pages yt-dlp downloads (into the process cwd), so we can
 * read data yt-dlp doesn't expose, e.g. TikTok slideshow images.
 */
export function buildDownloadArgs(
  url,
  {
    outDir,
    maxBytes,
    extractors,
    maxItems = 4,
    sort = DEFAULT_SORT,
    writePages = false,
    skipNoFormats = false,
    noPlaylist = false,
    directOnly = false,
    cookies,
    skipDownload = false,
  },
) {
  return [
    '--ignore-config', // don't pick up a user/system config with cookies etc.
    '--no-cache-dir',
    '--no-progress',
    '--no-warnings',
    '--no-mtime',
    '--restrict-filenames',
    '--use-extractors', extractors.join(','),
    '--socket-timeout', '20',
    '--retries', '2',
    '--playlist-items', `1:${maxItems}`,
    // Only the one item the URL points to (e.g. x.com/.../video/2), not the whole post.
    ...(noPlaylist ? ['--no-playlist'] : []),
    '--match-filter', '!is_live', // live broadcasts never end -> can't be saved
    '--downloader', 'native', // native downloader enforces --max-filesize
    '--concurrent-fragments', '4', // streamed (HLS/DASH) videos come in small pieces: fetch 4 at a time
    // Best quality up to 720p, preferring H.264/AAC (what Telegram plays everywhere).
    '-f', formatSelector(maxBytes, { directOnly }),
    '-S', sort,
    ...(writePages ? ['--write-pages'] : []),
    // Login: a private copy of the cookies file (yt-dlp rewrites the file it is given).
    ...(cookies ? ['--cookies', cookies] : []),
    // Only read the data (with writePages: the pages are saved for us to read), no media.
    ...(skipDownload ? ['--skip-download'] : []),
    // Skip items without video (e.g. photos in an Instagram carousel) instead of failing.
    ...(skipNoFormats ? ['--ignore-no-formats-error'] : []),
    '--merge-output-format', 'mp4',
    '--max-filesize', String(maxBytes),
    '-o', path.join(outDir, '%(id).80s.%(ext)s'),
    '--print', `video:${DURATION_MARKER}%(duration)s`, // printed before downloading: used to fit a size limit
    '--print', `video:${DIMS_MARKER}%(formats.:.width)j %(formats.:.height)j`, // sizes of every available format
    '--print', `after_move:${FILE_MARKER}%(filepath)s`,
    '--print', `after_move:${DESC_MARKER}%(description)+j`, // JSON string (raw UTF-8): stays on one line
    '--print', `after_move:${TITLE_MARKER}%(title)+j`,
    // --print implies --quiet, which hides "File is larger than max-filesize": we need that message.
    '--no-quiet',
    '--',
    url,
  ];
}

/**
 * yt-dlp arguments for the audio track only (made into an MP3 by us afterwards), plus the
 * thumbnail (cover.*) for the MP3's cover art. One item only, never a playlist.
 * maxSourceBytes: the downloaded audio may be bigger than the final MP3 (it is re-encoded
 * at a bitrate that fits), but not unlimited.
 */
export function buildAudioArgs(url, { outDir, extractors, maxSourceBytes, cookies }) {
  return [
    '--ignore-config',
    '--no-cache-dir',
    '--no-progress',
    '--no-warnings',
    '--no-mtime',
    '--restrict-filenames',
    '--use-extractors', extractors.join(','),
    '--socket-timeout', '20',
    '--retries', '2',
    '--no-playlist',
    '--playlist-items', '1',
    '--match-filter', '!is_live',
    '--downloader', 'native',
    '--concurrent-fragments', '4',
    // Audio only, a plain file download when there is one; about 160 kbps is plenty for an MP3 of up to 192 kbps.
    '-f', 'ba[protocol^=http]/ba',
    '-S', 'abr:160',
    '--max-filesize', String(maxSourceBytes),
    '--write-thumbnail',
    ...(cookies ? ['--cookies', cookies] : []),
    '-o', path.join(outDir, '%(id).80s.%(ext)s'),
    '-o', `thumbnail:${path.join(outDir, 'cover.%(ext)s')}`,
    '--print', `video:${DURATION_MARKER}%(duration)s`,
    '--print', `after_move:${FILE_MARKER}%(filepath)s`,
    '--print', `after_move:${TITLE_MARKER}%(title)+j`,
    '--print', `after_move:${ARTIST_MARKER}%(artist,creator,uploader,channel)+j`,
    '--no-quiet',
    '--',
    url,
  ];
}

/** The artist (or channel name) printed by yt-dlp for audio downloads, or null. */
export function parseArtist(stdout) {
  return parseMarker(stdout, ARTIST_MARKER);
}

/**
 * Pick formats that fit under maxBytes when the site reports sizes (most do).
 * "<?" lets formats with unknown size through; their size is checked after download.
 * The budget is split between video and audio, trying a big video share first and then a
 * bigger audio share: on long videos the best audio alone can be tens of MB, while a
 * lower-bitrate audio track still leaves room for the picture.
 * directOnly: only plain file downloads (no HLS streams). YouTube lists exact sizes for
 * those, so a too-large video is ruled out before anything is downloaded; its streams have
 * no size and could be hundreds of MB.
 */
export function formatSelector(maxBytes, { directOnly = false } = {}) {
  const direct = directOnly ? '[protocol^=http]' : '';
  const fits = (share) => {
    const n = Math.floor(maxBytes * share);
    return `${direct}[filesize<?${n}][filesize_approx<?${n}]`;
  };
  return [`bv*${fits(0.8)}+ba${fits(0.2)}`, `bv*${fits(0.6)}+ba${fits(0.4)}`, `b${fits(1)}`].join('/');
}

/** Video duration in seconds printed by yt-dlp, or null if unknown. */
export function parseDuration(stdout = '') {
  // Several items (a carousel): the longest one decides whether a size limit can be met.
  const values = stdout
    .split('\n')
    .filter((l) => l.startsWith(DURATION_MARKER))
    .map((l) => Number(l.slice(DURATION_MARKER.length)))
    .filter((n) => Number.isFinite(n) && n > 0);
  return values.length ? Math.max(...values) : null;
}

/** Final file paths printed by yt-dlp, restricted to files inside outDir. */
/** The video's description (post text) printed by yt-dlp, or null. */
export function parseDescription(stdout) {
  return parseMarker(stdout, DESC_MARKER);
}

/**
 * The best quality the site offers for the (first) video: the largest short side among its
 * formats (720 for 1280x720 or 720x1280), or null if unknown.
 */
export function parseBestRes(stdout = '') {
  const line = stdout.split('\n').find((l) => l.startsWith(DIMS_MARKER));
  const m = line?.slice(DIMS_MARKER.length).match(/^(\[[^\]]*\]) (\[[^\]]*\])$/);
  if (!m) return null;
  let widths, heights;
  try {
    [widths, heights] = [JSON.parse(m[1]), JSON.parse(m[2])];
  } catch {
    return null;
  }
  if (!Array.isArray(widths) || widths.length !== heights.length) return null;
  const sides = widths.map((w, i) => Math.min(w, heights[i])).filter((n) => Number.isFinite(n) && n > 0);
  return sides.length ? Math.max(...sides) : null;
}

/** The video's title printed by yt-dlp, or null. */
export function parseTitle(stdout) {
  return parseMarker(stdout, TITLE_MARKER);
}

function parseMarker(stdout = '', marker) {
  const line = stdout.split('\n').find((l) => l.startsWith(marker));
  if (!line) return null;
  try {
    const value = JSON.parse(line.slice(marker.length));
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

export function parseOutputFiles(stdout, outDir) {
  const root = path.resolve(outDir) + path.sep;
  return stdout
    .split('\n')
    .filter((l) => l.startsWith(FILE_MARKER))
    .map((l) => path.resolve(l.slice(FILE_MARKER.length).trim()))
    .filter((p) => p.startsWith(root));
}

/** Map yt-dlp's output to a typed error. */
export function classifyError(output, { maxBytes } = {}) {
  const s = output || '';
  // "Requested format is not available": with our selector, only size can rule every format out.
  if (/larger than max-filesize|Requested format is not available/i.test(s)) return new MediaTooLargeError(maxBytes);
  if (/does not pass filter \(!is_live\)|is_live|live event will begin|Premieres in/i.test(s)) return new LiveStreamError();
  // YouTube's anti-bot check for logged-out visitors (not about this video).
  if (/confirm you.re not a bot/i.test(s)) {
    return new DownloadError('upstream bot check', { upstream: 'bot-check', key: 'error.youtubeBotCheck' });
  }
  // Copy-protected video (some Vimeo videos): it can't be saved.
  if (/DRM protected/i.test(s)) return new NoMediaError('error.drm');
  if (/No video found|No video formats found|There's no video in this|does not contain any video/i.test(s)) {
    return new NoMediaError();
  }
  if (/rate-limit for accessing posts anonymously/i.test(s)) {
    return new DownloadError('upstream rate limited', { upstream: 429, key: 'error.instagramRateLimited' });
  }
  if (/log ?in|cookies|registered users|This content isn't available|private video|Sign in|members-only|Join this channel/i.test(s)) {
    return new PrivateContentError();
  }
  if (/IP address is blocked|not available in your (country|region)|geo.?restrict/i.test(s)) return new RegionBlockedError();
  if (/Unsupported URL|No suitable extractor/i.test(s)) return new UnsupportedUrlError();
  // Facebook answers 404 to logged-out visitors for non-public or deleted posts.
  if (/HTTP Error 404|HTTP Error 410/i.test(s)) {
    return new NoMediaError('error.notFound');
  }
  if (/HTTP Error 429|Too Many Requests/i.test(s)) {
    return new DownloadError('upstream rate limited', { upstream: 429 });
  }
  return new DownloadError('yt-dlp failed', { stderrTail: sanitizeForLog(lastLine(s)) });
}

/**
 * Run yt-dlp. Resolves { stdout, stderr }; rejects with a typed AppError.
 */
export async function runYtDlp(args, { binary = 'yt-dlp', timeoutMs, maxBytes, cwd, allowNoFormats = false } = {}) {
  let result;
  try {
    result = await runProcess(binary, args, { timeoutMs, cwd });
  } catch (err) {
    if (err.timedOut) throw new DownloadTimeoutError();
    if (err.notFound) throw new DownloadError('yt-dlp is not installed or not on PATH', { cause: err });
    // Items without video (photos in a carousel) make yt-dlp exit 1 even though the rest
    // downloaded: when those are the only errors, the run succeeded.
    if (allowNoFormats && onlyNoFormatErrors(err.stderr)) {
      result = { stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
    } else throw withDuration(classifyError(`${err.stderr ?? ''}\n${err.stdout ?? ''}`, { maxBytes }), err.stdout);
  }
  // yt-dlp exits 0 but skips files that are too large or filtered out.
  const all = `${result.stdout}\n${result.stderr}`;
  if (/larger than max-filesize/i.test(all) || (allowNoFormats && NONE_FIT.test(result.stderr))) {
    const tooLarge = withDuration(new MediaTooLargeError(maxBytes), result.stdout);
    // Multi-item run: the caller decides (other items may have downloaded fine).
    if (allowNoFormats) return { ...result, tooLarge };
    throw tooLarge;
  }
  if (/does not pass filter/i.test(all)) throw new LiveStreamError();
  return result;
}

// An item without video (a photo), or a link-preview card no allowed extractor handles.
const NO_FORMATS = /No video formats found|There is no video in this post|No suitable extractor found/i;
// With our size-aware format selector, "Requested format is not available" means "every format is too large".
const NONE_FIT = /Requested format is not available/i;

/**
 * Multi-item runs: true when every ERROR line is about one item only (no video in it, or
 * too large), so the other items are fine. At least one ERROR line is required.
 */
export function onlyNoFormatErrors(stderr = '') {
  const errors = stderr.split('\n').filter((l) => l.startsWith('ERROR:'));
  return errors.length > 0 && errors.every((l) => NO_FORMATS.test(l) || NONE_FIT.test(l));
}

/** Too-large errors carry the duration, so the caller can pick a bitrate that fits. */
function withDuration(err, stdout) {
  if (err instanceof MediaTooLargeError) err.duration = parseDuration(stdout);
  return err;
}

/** Remove URLs and "[extractor] id:" prefixes, so logs don't reveal what a user viewed. */
export function sanitizeForLog(line = '') {
  return line
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/\[([^\]]+)\] [^:\s]+:/g, '[$1] <id>:')
    .slice(0, 300);
}

function lastLine(s) {
  return s.trim().split('\n').pop() ?? '';
}
