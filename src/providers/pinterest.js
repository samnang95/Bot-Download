import { BROWSER_HEADERS, httpGet } from '../engines/http.js';
import { DownloadError, DownloadTimeoutError, NoMediaError } from '../errors/index.js';
import { resolveShortLink as defaultResolve } from '../services/linkResolver.js';
import { downloadImages, downloadVideoAdaptive, reducedNote } from './common/media.js';
import { addNote, note } from '../i18n/index.js';

const EXTRACTORS = ['Pinterest'];
const MAX_IMAGES = 20;
const IMAGE_HOSTS = ['i.pinimg.com'];
const STATIC_IMAGE = /\.(?:jpe?g|png|webp)$/i;

export const canonicalPinterestUrl = (id) => `https://www.pinterest.com/pin/${id}/`;

/** Pinterest's public pin data endpoint (the same one yt-dlp and the logged-out website use). */
export const pinApiUrl = (id) =>
  `https://www.pinterest.com/resource/PinResource/get/?data=${encodeURIComponent(
    JSON.stringify({ options: { field_set_key: 'unauth_react_main_pin', id: String(id) } }),
  )}`;

/** Only Pinterest's image CDN over https: the SSRF guard for image URLs (they come from pin data). */
export function isAllowedPinterestImage(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.port && !u.username && IMAGE_HOSTS.includes(u.hostname);
  } catch {
    return false;
  }
}

/** Read the pin's data. A missing pin (deleted, private or a wrong ID) is a 404. */
export async function fetchPin(id, { get = httpGet } = {}) {
  let res;
  try {
    res = await get(pinApiUrl(id), {
      maxBytes: 4 * 1024 * 1024,
      headers: { ...BROWSER_HEADERS, Accept: 'application/json', 'X-Pinterest-PWS-Handler': 'www/[username].js' },
    });
  } catch (err) {
    if (err.timedOut) throw new DownloadTimeoutError();
    throw new DownloadError('pin request failed', { cause: err });
  }
  if (res.status === 404) throw new NoMediaError('error.notFound');
  if (res.status !== 200) throw new DownloadError(`pin request failed: HTTP ${res.status}`);
  let data;
  try {
    data = JSON.parse(res.body.toString('utf8'))?.resource_response?.data;
  } catch (err) {
    throw new DownloadError('pin data is not JSON', { cause: err });
  }
  if (!data || typeof data !== 'object') throw new NoMediaError('error.notFound');
  return data;
}

/**
 * Image URLs of one picture, best first: the original, then the other sizes from largest.
 * GIFs are left out (Telegram photos must be still images; the GIF's 736x version is a JPEG).
 * Returns { url, fallback } (fallback: a smaller copy, used when the original fails or is too large).
 */
export function bestImage(images) {
  if (!images || typeof images !== 'object') return null;
  const orig = [images.orig, images.originals];
  const rest = Object.values(images)
    .filter((v) => v && typeof v === 'object')
    .sort((a, b) => (Number(b.width) || 0) - (Number(a.width) || 0));
  const urls = [];
  for (const v of [...orig, ...rest]) {
    const url = v?.url;
    if (typeof url !== 'string' || !isAllowedPinterestImage(url) || urls.includes(url)) continue;
    if (!STATIC_IMAGE.test(new URL(url).pathname)) continue;
    urls.push(url);
  }
  if (urls.length === 0) return null;
  const fallback = urls.find((u) => u !== urls[0] && /\/736x\//.test(u)) ?? urls[1];
  return fallback ? { url: urls[0], fallback } : { url: urls[0] };
}

const storyBlocks = (data) =>
  (Array.isArray(data?.story_pin_data?.pages) ? data.story_pin_data.pages : []).flatMap((p) => (Array.isArray(p?.blocks) ? p.blocks : []));

const hasVideoList = (v) => Boolean(v?.video_list && typeof v.video_list === 'object' && Object.keys(v.video_list).length > 0);

/** The pin is (or contains) a video uploaded to Pinterest. */
export const pinHasVideo = (data) => hasVideoList(data?.videos) || storyBlocks(data).some((b) => hasVideoList(b?.video));

/** The pin only shows a video hosted elsewhere (YouTube, Vimeo…): Pinterest has no copy of it. */
export const isExternalVideo = (data) =>
  Boolean(data?.embed?.src) && String(data?.domain ?? '').toLowerCase() !== 'uploaded by user';

/**
 * The pictures of an image pin, in order: carousel slots, then story (idea) pin pages,
 * else the pin's single image. Returns { images: [{ url, fallback, key }], total }.
 */
export function pinImages(data) {
  const slots = data?.carousel_data?.carousel_slots;
  let sources;
  if (Array.isArray(slots) && slots.length > 0) sources = slots.map((s) => s?.images);
  else {
    const pages = storyBlocks(data).filter((b) => b?.image?.images);
    sources = pages.length > 0 ? pages.map((b) => b.image.images) : [data?.images];
  }
  const images = sources
    .map(bestImage)
    .filter(Boolean)
    .slice(0, MAX_IMAGES)
    .map((img, key) => ({ ...img, key }));
  return { images, total: sources.length };
}

/** Caption text: the pin's title, else its description. */
export function pinText(data) {
  for (const v of [data?.title, data?.grid_title, data?.description]) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

/**
 * Pinterest provider (public pins only, no login):
 * - video pins (and idea pins with a video): yt-dlp
 * - image pins, carousels and idea pins with pictures: the original images from i.pinimg.com
 */
export function createPinterestProvider({
  config,
  resolveShortLink = defaultResolve,
  download = (url, dir, opts) => downloadVideoAdaptive(url, dir, config, opts),
  get = httpGet,
}) {
  const getImages = (images, dir, prefix) =>
    downloadImages(
      images.map(({ url, key }) => ({ url, key })),
      dir,
      { isAllowed: isAllowedPinterestImage, get, headers: { Referer: 'https://www.pinterest.com/' }, ffmpegPath: config.ffmpegPath, prefix },
    );

  return {
    id: 'pinterest',
    name: 'Pinterest',

    async fetch(detection, dir, options = {}) {
      // pin.it short links are resolved by us, checking every redirect stays on Pinterest.
      const resolved = await resolveShortLink(detection);
      if (resolved.kind !== 'pin') throw new NoMediaError(NOT_A_PIN);

      const data = await fetchPin(resolved.id, { get });
      const text = pinText(data);

      if (pinHasVideo(data)) {
        const result = await download(canonicalPinterestUrl(resolved.id), dir, {
          extractors: EXTRACTORS,
          maxHeight: options.maxHeight,
          maxItems: 1,
          noPlaylist: true,
        });
        const items = result?.items ?? [];
        if (items.length === 0) throw new NoMediaError();
        if (text) items.text = text;
        if (result.reduced) addNote(items, reducedNote(result.height, config.maxFileSizeBytes));
        return items;
      }
      if (isExternalVideo(data)) throw new NoMediaError(EXTERNAL_VIDEO);

      const { images, total } = pinImages(data);
      if (images.length === 0) throw new NoMediaError();

      // Originals first; any that failed (too large, gone) are tried again at 736 px.
      let photos = [];
      let firstError = null;
      try {
        photos = await getImages(images, dir, 'photo');
      } catch (err) {
        if (err instanceof DownloadTimeoutError) throw err;
        firstError = err;
      }
      const got = new Set(photos.map((p) => p.key));
      const retry = images.filter((img) => !got.has(img.key) && img.fallback).map((img) => ({ url: img.fallback, key: img.key }));
      if (retry.length > 0) {
        try {
          photos = [...photos, ...(await getImages(retry, dir, 'photo-small'))].sort((a, b) => a.key - b.key);
        } catch (err) {
          if (err instanceof DownloadTimeoutError) throw err;
          firstError ??= err;
        }
      }
      if (photos.length === 0) throw firstError ?? new NoMediaError();

      if (text) photos.text = text;
      if (total > photos.length) addNote(photos, note('note.someOfPhotos', { n: photos.length, total }));
      return photos;
    },
  };
}

const NOT_A_PIN = 'error.notAPost.pinterest'; // message keys
const EXTERNAL_VIDEO = 'error.pinterest.external';
