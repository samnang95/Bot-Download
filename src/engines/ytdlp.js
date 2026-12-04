import path from 'node:path';
import { runProcess } from './process.js';
import {
  DownloadError,
  DownloadTimeoutError,
  LiveStreamError,
  MediaTooLargeError,
  NoMediaError,
  PrivateContentError,
  UnsupportedUrlError,
} from '../errors/index.js';

export { childEnv } from './process.js';

const FILE_MARKER = 'TBOT_FILE:';
const DESC_MARKER = 'TBOT_DESC:';

/**
 * Build yt-dlp arguments for downloading one URL into outDir.
 * - The URL comes after `--`, so a value starting with "-" can never be read as an option.
 * - Only the given extractors may run (no "generic" extractor that follows redirects anywhere).
 */
export function buildDownloadArgs(url, { outDir, maxBytes, extractors, maxItems = 4 }) {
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
    '--match-filter', '!is_live', // live broadcasts never end -> can't be saved
    '--downloader', 'native', // native downloader enforces --max-filesize
    // Best quality up to 720p, preferring H.264/AAC (what Telegram plays everywhere).
    '-f', 'bv*+ba/b',
    '-S', 'res:720,vcodec:h264,acodec:aac,ext:mp4:m4a',
    '--merge-output-format', 'mp4',
    '--max-filesize', String(maxBytes),
    '-o', path.join(outDir, '%(id).80s.%(ext)s'),
    '--print', `after_move:${FILE_MARKER}%(filepath)s`,
    '--print', `after_move:${DESC_MARKER}%(description)j`, // JSON string: stays on one line
    '--',
    url,
  ];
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
  if (/larger than max-filesize/i.test(s)) return new MediaTooLargeError(maxBytes);
  if (/does not pass filter \(!is_live\)|is_live/i.test(s)) return new LiveStreamError();
  if (/No video found|No video formats found|There's no video in this|does not contain any video/i.test(s)) {
    return new NoMediaError();
  }
  if (/log ?in|cookies|registered users|This content isn't available|private video|Sign in/i.test(s)) {
    return new PrivateContentError();
  }
  if (/Unsupported URL|No suitable extractor/i.test(s)) return new UnsupportedUrlError();
  // Facebook answers 404 to logged-out visitors for non-public or deleted posts.
  if (/HTTP Error 404|HTTP Error 410/i.test(s)) {
    return new NoMediaError(
      "Facebook says that post doesn't exist for public visitors. It may be private (friends-only) or deleted. " +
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
export async function runYtDlp(args, { binary = 'yt-dlp', timeoutMs, maxBytes } = {}) {
  let result;
  try {
    result = await runProcess(binary, args, { timeoutMs });
  } catch (err) {
    if (err.timedOut) throw new DownloadTimeoutError();
    if (err.notFound) throw new DownloadError('yt-dlp is not installed or not on PATH', { cause: err });
    throw classifyError(`${err.stderr ?? ''}\n${err.stdout ?? ''}`, { maxBytes });
  }
  // yt-dlp exits 0 but skips files that are too large or filtered out.
  const all = `${result.stdout}\n${result.stderr}`;
  if (/larger than max-filesize/i.test(all)) throw new MediaTooLargeError(maxBytes);
  if (/does not pass filter/i.test(all)) throw new LiveStreamError();
  return result;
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
