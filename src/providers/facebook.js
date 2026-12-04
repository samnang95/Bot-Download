import { stat } from 'node:fs/promises';
import path from 'node:path';
import { buildDownloadArgs, parseDescription, parseOutputFiles, runYtDlp } from '../engines/ytdlp.js';
import { probeVideo, transcodeToH264 } from '../engines/ffmpeg.js';
import { MediaTooLargeError, NoMediaError } from '../errors/index.js';
import { resolveShortLink as defaultResolve } from '../services/linkResolver.js';
import { fetchFacebookAlbum, fetchFacebookPhotos } from './facebookPhotos.js';

const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv']);
const PHOTO_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const EXTRACTORS = ['facebook', 'facebook:reel'];
// Kinds that can only be video; posts and shares may hold photos, videos or both.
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
 * Facebook provider. Everything a logged-out visitor can see:
 * - videos and reels: yt-dlp
 * - photo links: that photo, full size
 * - albums: the album's photos
 * - posts: their videos AND photos (mixed posts get both)
 * Results carry optional .text (post text for the caption) and .note ("10 of 15 photos").
 */
export function createFacebookProvider({
  config,
  resolveShortLink = defaultResolve,
  fetchPhotos = (url, dir, opts) => fetchFacebookPhotos(url, dir, { budgetMs: config.downloadTimeoutMs, ...opts }),
  fetchAlbum = (url, dir) => fetchFacebookAlbum(url, dir, { budgetMs: config.downloadTimeoutMs }),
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
        if (resolved.kind === 'album') return await fetchAlbum(url, dir);
        return await fetchPost(url, dir);
      } catch (err) {
        if (err instanceof NoMediaError) throw new NoMediaError(NO_MEDIA_MESSAGE);
        throw err;
      }
    },
  };

  /** A post may contain videos, photos or both. */
  async function fetchPost(url, dir) {
    let videos = null;
    try {
      videos = await downloadVideo(url, dir);
    } catch (err) {
      if (!(err instanceof NoMediaError)) throw err;
    }

    let photos = null;
    try {
      // With a video present, only take objects typed as Photo (never the video's thumbnail).
      photos = await fetchPhotos(url, dir, { typedOnly: Boolean(videos) });
    } catch (err) {
      if (!videos) throw err; // nothing else to send
      // The video is enough; the photo part is optional.
    }

    if (!videos) return photos;
    if (!photos) return videos;
    const items = [...videos, ...photos];
    items.text = photos.text ?? videos.text;
    items.note = photos.note;
    return items;
  }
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
  const text = parseDescription(stdout);
  if (text) items.text = text;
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
