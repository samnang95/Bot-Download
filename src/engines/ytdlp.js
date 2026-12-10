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
const DURATION_MARKER = 'TBOT_DUR:';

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
  { outDir, maxBytes, extractors, maxItems = 4, sort = DEFAULT_SORT, writePages = false, skipNoFormats = false, noPlaylist = false },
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
    '-f', formatSelector(maxBytes),
    '-S', sort,
    ...(writePages ? ['--write-pages'] : []),
    // Skip items without video (e.g. photos in an Instagram carousel) instead of failing.
    ...(skipNoFormats ? ['--ignore-no-formats-error'] : []),
    '--merge-output-format', 'mp4',
    '--max-filesize', String(maxBytes),
    '-o', path.join(outDir, '%(id).80s.%(ext)s'),
    '--print', `video:${DURATION_MARKER}%(duration)s`, // printed before downloading: used to fit a size limit
    '--print', `after_move:${FILE_MARKER}%(filepath)s`,
    '--print', `after_move:${DESC_MARKER}%(description)+j`, // JSON string (raw UTF-8): stays on one line
    // --print implies --quiet, which hides "File is larger than max-filesize": we need that message.
    '--no-quiet',
    '--',
    url,
  ];
}

/**
 * Pick formats that fit under maxBytes when the site reports sizes (most do).
 * "<?" lets formats with unknown size through; their size is checked after download.
 * Video gets 90% of the budget, leaving room for the audio track.
 */
export function formatSelector(maxBytes) {
  const v = Math.floor(maxBytes * 0.9);
  const fits = (n) => `[filesize<?${n}][filesize_approx<?${n}]`;
  return `bv*${fits(v)}+ba/b${fits(maxBytes)}`;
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
  const line = stdout.split('\n').find((l) => l.startsWith(DESC_MARKER));
  if (!line) return null;
  try {
    const value = JSON.parse(line.slice(DESC_MARKER.length));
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
  if (/does not pass filter \(!is_live\)|is_live/i.test(s)) return new LiveStreamError();
  if (/No video found|No video formats found|There's no video in this|does not contain any video/i.test(s)) {
    return new NoMediaError();
  }
  if (/rate-limit for accessing posts anonymously/i.test(s)) {
    return new DownloadError('upstream rate limited', {
      upstream: 429,
      userMessage: 'Instagram is limiting downloads from this bot right now. Please try again in a few minutes.',
    });
  }
  if (/log ?in|cookies|registered users|This content isn't available|private video|Sign in/i.test(s)) {
    return new PrivateContentError();
  }
  if (/IP address is blocked|not available in your (country|region)|geo.?restrict/i.test(s)) return new RegionBlockedError();
  if (/Unsupported URL|No suitable extractor/i.test(s)) return new UnsupportedUrlError();
  // Facebook answers 404 to logged-out visitors for non-public or deleted posts.
  if (/HTTP Error 404|HTTP Error 410/i.test(s)) {
    return new NoMediaError(
      "That post doesn't exist for public visitors. It may be private (friends-only) or deleted. " +
        'Open the link in a private/incognito browser window: if you can\'t see it there, I can\'t either.',
    );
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
