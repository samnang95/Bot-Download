import { stat } from 'node:fs/promises';
import path from 'node:path';
import { buildDownloadArgs, parseOutputFiles, runYtDlp } from '../engines/ytdlp.js';
import { probeVideo, transcodeToH264 } from '../engines/ffmpeg.js';
import { MediaTooLargeError, NoMediaError } from '../errors/index.js';
import { resolveShortLink as defaultResolve } from '../services/linkResolver.js';
import { fetchFacebookPhotos as defaultFetchPhotos } from './facebookPhotos.js';

const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv']);
const PHOTO_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const EXTRACTORS = ['facebook', 'facebook:reel'];
// Kinds that can only be video; everything else (posts, shares) may be a photo post.
const VIDEO_ONLY = new Set(['reel', 'video']);

export const NO_MEDIA_MESSAGE =
  "I couldn't find a public video or photo in that post.\n\n" +
  '• Text-only posts have nothing to save.\n' +
  "• Private, friends-only and group posts need a login, so they can't be saved.\n\n" +
  "Tip: open the link in a private/incognito browser window. If you can't see the post there, I can't either.";

/** fb.com / m.facebook.com etc. -> www.facebook.com, which yt-dlp's facebook extractors accept. */
export function canonicalFacebookUrl(url) {
  const u = new URL(url);
  u.hostname = 'www.facebook.com';
  return u.toString();
}

/**
 * Facebook provider.
 * - Videos and reels: yt-dlp.
 * - Posts: try video first; if there is none, take the post's public photos.
 * - Photo links: photos directly.
 */
export function createFacebookProvider({
  config,
  resolveShortLink = defaultResolve,
  fetchPhotos = (url, dir) => defaultFetchPhotos(url, dir, { budgetMs: config.downloadTimeoutMs }),
  downloadVideo = (url, dir) => downloadVideoWithYtDlp(url, dir, config),
}) {
  return {
    id: 'facebook',
    name: 'Facebook',

    /** Download media for a detection result into dir. Returns [{ type, path, size, width?, height?, duration? }]. */
    async fetch(detection, dir) {
      // Share links are resolved here (not by yt-dlp), so every redirect is checked.
      const resolved = await resolveShortLink(detection);
      const url = canonicalFacebookUrl(resolved.url);

      if (VIDEO_ONLY.has(resolved.kind)) return downloadVideo(url, dir);

      try {
        if (resolved.kind === 'photo') return await fetchPhotos(url, dir);
        try {
          return await downloadVideo(url, dir);
        } catch (err) {
          if (!(err instanceof NoMediaError)) throw err;
          return await fetchPhotos(url, dir); // no video in this post: use its photos
        }
      } catch (err) {
        if (err instanceof NoMediaError) throw new NoMediaError(NO_MEDIA_MESSAGE);
        throw err;
      }
    },
  };
}

async function downloadVideoWithYtDlp(url, dir, config) {
  const { stdout } = await runYtDlp(
    buildDownloadArgs(url, { outDir: dir, maxBytes: config.maxFileSizeBytes, extractors: EXTRACTORS }),
    { binary: config.ytdlpPath, timeoutMs: config.downloadTimeoutMs, maxBytes: config.maxFileSizeBytes },
  );

  const items = [];
  for (const file of parseOutputFiles(stdout, dir)) {
    const item = await prepareItem(file, dir, config);
    if (item) items.push(item);
  }
  if (items.length === 0) throw new NoMediaError();
  return items;
}

/** Make a downloaded file ready for Telegram: H.264 video, known size/dimensions, under the limit. */
async function prepareItem(file, dir, config) {
  const ext = path.extname(file).toLowerCase();
  const exists = await stat(file).catch(() => null);
  if (!exists || exists.size === 0) return null;

  if (PHOTO_EXT.has(ext)) return checkSize({ type: 'photo', path: file, size: exists.size }, config);
  if (!VIDEO_EXT.has(ext)) return null;

  const tools = { ffprobePath: config.ffprobePath };
  let info = await probeVideo(file, tools);
  if (!info) return null;

  let finalPath = file;
  if (info.codec !== 'h264' || ext !== '.mp4') {
    finalPath = path.join(dir, `${path.basename(file, ext)}.h264.mp4`);
    await transcodeToH264(file, finalPath, { ffmpegPath: config.ffmpegPath, timeoutMs: config.downloadTimeoutMs });
    info = (await probeVideo(finalPath, tools)) ?? info;
  }

  const { size } = await stat(finalPath);
  return checkSize({ type: 'video', path: finalPath, size, width: info.width, height: info.height, duration: info.duration }, config);
}

function checkSize(item, config) {
  // Defense in depth: Facebook often doesn't report sizes up front.
  if (item.size > config.maxFileSizeBytes) throw new MediaTooLargeError(config.maxFileSizeBytes);
  return item;
}
