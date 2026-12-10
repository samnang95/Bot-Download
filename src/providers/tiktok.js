import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { httpGet } from '../engines/http.js';
import { NoMediaError } from '../errors/index.js';
import { resolveShortLink as defaultResolve } from '../services/linkResolver.js';
import { downloadImages, downloadVideoAdaptive, reducedNote } from './common/media.js';
import { addNote, note } from '../i18n/index.js';

const EXTRACTORS = ['TikTok'];
const MAX_IMAGES = 30;
const CDN_HOSTS = ['tiktokcdn.com', 'tiktokcdn-us.com', 'tiktokcdn-eu.com', 'ibyteimg.com', 'byteimg.com'];

/** Only TikTok's image CDNs over https: the SSRF guard for slideshow image URLs (they come from page data). */
export function isAllowedTikTokImage(raw) {
  try {
    const u = new URL(raw);
    return (
      u.protocol === 'https:' && !u.port && !u.username && CDN_HOSTS.some((d) => u.hostname === d || u.hostname.endsWith(`.${d}`))
    );
  } catch {
    return false;
  }
}

/** Canonical URL yt-dlp's TikTok extractor accepts for any post (video or photo). */
export const canonicalTikTokUrl = (id) => `https://www.tiktok.com/@/video/${id}`;

/** Read the post data (itemStruct) from the pages yt-dlp saved with --write-pages. */
export async function readItemStruct(pagesDir, id) {
  const files = await readdir(pagesDir).catch(() => []);
  for (const name of files.filter((f) => f.endsWith('.dump'))) {
    const html = await readFile(path.join(pagesDir, name), 'utf8').catch(() => '');
    const item = parseItemStruct(html);
    if (item && String(item.id) === String(id)) return item;
  }
  return null;
}

export function parseItemStruct(html) {
  const m = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([^<]+)<\/script>/);
  if (!m) return null;
  try {
    return JSON.parse(m[1])?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct ?? null;
  } catch {
    return null;
  }
}

/** Slideshow image URLs, one per image (preferring JPEG, then any allowed URL). */
export function slideshowImages(item) {
  const images = item?.imagePost?.images ?? [];
  return images
    .map((img) => {
      const urls = (img?.imageURL?.urlList ?? []).filter((u) => typeof u === 'string' && isAllowedTikTokImage(u));
      const url = urls.find((u) => /jpe?g/i.test(u)) ?? urls[0];
      return url ? { url } : null;
    })
    .filter(Boolean)
    .slice(0, MAX_IMAGES);
}

/**
 * TikTok provider (public posts only, no login):
 * - videos: yt-dlp, H.264 preferred
 * - photo slideshows: images read from the page yt-dlp downloads
 * The post text is returned as items.text for the caption.
 */
export function createTikTokProvider({
  config,
  resolveShortLink = defaultResolve,
  download = (url, dir, opts) => downloadVideoAdaptive(url, dir, config, opts),
  get = httpGet,
}) {
  return {
    id: 'tiktok',
    name: 'TikTok',

    /** options.maxHeight: the user's chosen video quality (falls back to lower if too large). */
    async fetch(detection, dir, options = {}) {
      // Short links (vm./vt./t/) are resolved by us, checking every redirect stays on TikTok.
      const resolved = await resolveShortLink(detection);
      if (resolved.kind !== 'video' && resolved.kind !== 'photo') throw new NoMediaError(NOT_A_POST);

      const pagesDir = path.join(dir, 'pages');
      await mkdir(pagesDir, { recursive: true });

      let result = null;
      let downloadError = null;
      try {
        result = await download(canonicalTikTokUrl(resolved.id), dir, {
          extractors: EXTRACTORS,
          maxHeight: options.maxHeight,
          writePages: true,
          cwd: pagesDir,
        });
      } catch (err) {
        downloadError = err;
      }

      const item = await readItemStruct(pagesDir, resolved.id);
      const images = slideshowImages(item);
      if (images.length > 0) {
        // Slideshow: yt-dlp only gets its background music, so send the images instead.
        const photos = await downloadImages(images, dir, {
          isAllowed: isAllowedTikTokImage,
          get,
          headers: { Referer: 'https://www.tiktok.com/' },
          ffmpegPath: config.ffmpegPath,
        });
        if (photos.length > 0) {
          if (item.desc) photos.text = item.desc;
          const total = item.imagePost.images.length;
          if (total > photos.length) addNote(photos, note('note.someOfPhotos', { n: photos.length, total }));
          return photos;
        }
      }

      if (downloadError) throw downloadError;
      const items = result?.items ?? [];
      if (items.length === 0) throw new NoMediaError();
      const text = result.description ?? item?.desc;
      if (text) items.text = text;
      if (result.reduced) addNote(items, reducedNote(result.height, config.maxFileSizeBytes));
      return items;
    },
  };
}

const NOT_A_POST = 'error.notAPost.tiktok'; // message key
