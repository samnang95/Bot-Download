import { httpGet } from '../engines/http.js';
import { withLogin } from '../services/cookies.js';
import { NoMediaError } from '../errors/index.js';
import { downloadVideoAdaptive, reducedNote } from './common/media.js';
import { addNote, mergeNotes } from '../i18n/index.js';
import { resolveShortLink as defaultResolve } from '../services/linkResolver.js';
import { fetchFacebookAlbum, fetchFacebookPhotos } from './facebookPhotos.js';

const EXTRACTORS = ['facebook', 'facebook:reel'];
// Kinds that can only be video; posts and shares may hold photos, videos or both.
const VIDEO_ONLY = new Set(['reel', 'video']);

export const NO_MEDIA_MESSAGE = 'error.facebookNoMedia'; // message key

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
  fetchPhotos = (url, dir, opts) =>
    fetchFacebookPhotos(url, dir, { budgetMs: config.downloadTimeoutMs, ffmpegPath: config.ffmpegPath, ...opts }),
  fetchAlbum = (url, dir, opts) => fetchFacebookAlbum(url, dir, { budgetMs: config.downloadTimeoutMs, ffmpegPath: config.ffmpegPath, ...opts }),
  downloadVideo = (url, dir, opts) => downloadVideoWithYtDlp(url, dir, config, opts),
}) {
  return {
    id: 'facebook',
    name: 'Facebook',

    /** Download media for a detection result into dir. Returns [{ type, path, size, width?, height?, duration? }]. */
    /** options.maxHeight: the user's chosen video quality (falls back to lower if too large). */
    async fetch(detection, dir, options = {}) {
      // Share links are resolved here (not by yt-dlp), so every redirect is checked.
      const resolved = await resolveShortLink(detection);
      const url = canonicalFacebookUrl(resolved.url);

      if (VIDEO_ONLY.has(resolved.kind)) return downloadVideo(url, dir, options);
      // With a login, page requests to Facebook carry its cookies (images on its CDN never do).
      const pageOpts = options.login ? { get: withLogin(httpGet, options.login) } : {};

      try {
        if (resolved.kind === 'photo') return await fetchPhotos(url, dir, pageOpts);
        if (resolved.kind === 'album') return await fetchAlbum(url, dir, pageOpts);
        return await fetchPost(url, dir, options);
      } catch (err) {
        if (err instanceof NoMediaError) throw new NoMediaError(NO_MEDIA_MESSAGE);
        throw err;
      }
    },
  };

  /** A post may contain videos, photos or both. */
  async function fetchPost(url, dir, options) {
    let videos = null;
    try {
      videos = await downloadVideo(url, dir, options);
    } catch (err) {
      if (!(err instanceof NoMediaError)) throw err;
    }

    let photos = null;
    try {
      // With a video present, only take objects typed as Photo (never the video's thumbnail).
      photos = await fetchPhotos(url, dir, { typedOnly: Boolean(videos), ...(options.login && { get: withLogin(httpGet, options.login) }) });
    } catch (err) {
      if (!videos) throw err; // nothing else to send
      // The video is enough; the photo part is optional.
    }

    if (!videos) return photos;
    if (!photos) return videos;
    const items = [...videos, ...photos];
    items.text = photos.text ?? videos.text;
    mergeNotes(items, videos, photos);
    return items;
  }
}

async function downloadVideoWithYtDlp(url, dir, config, { maxHeight, login } = {}) {
  const { items, description, height, reduced } = await downloadVideoAdaptive(url, dir, config, {
    extractors: EXTRACTORS,
    maxHeight,
    cookies: login?.file,
  });
  if (items.length === 0) throw new NoMediaError();
  if (description) items.text = description;
  if (reduced) addNote(items, reducedNote(height, config.maxFileSizeBytes));
  return items;
}
