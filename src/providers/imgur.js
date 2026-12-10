import { httpGet } from '../engines/http.js';
import { NoMediaError } from '../errors/index.js';
import { decodeEntities } from './facebookPhotos.js';
import { downloadMediaList, fetchPage, hostAllowed } from './common/direct.js';

const MAX_ITEMS = 20;
const GENERIC_TITLE = /^Imgur(?::|$)/i;

export const isAllowedImgurMedia = (url) => hostAllowed(url, ['i.imgur.com']);

/** A <meta property|name="key" ... content="…"> value (Imgur puts other attributes in between). */
export function imgurMeta(html, key) {
  const tag = html.match(new RegExp(`<meta (?:property|name)="${key.replace(/[.:]/g, '\\$&')}"[^>]*>`))?.[0];
  const raw = tag?.match(/content="([^"]*)"/)?.[1];
  return raw === undefined ? null : decodeEntities(raw);
}

/** The post data the album/gallery page carries (window.postDataJSON, a JSON string in a JS string). */
export function imgurPostData(html) {
  const m = html.match(/window\.postDataJSON\s*=\s*("(?:[^"\\]|\\.)*")/);
  if (!m) return null;
  try {
    // JS allows \' in strings, JSON does not.
    return JSON.parse(JSON.parse(m[1].replace(/\\'/g, "'")));
  } catch {
    return null;
  }
}

/** One media item of the post data as a download entry: photos as they are, GIFs and videos as MP4. */
function entryOf(m) {
  if (typeof m?.id !== 'string' || !/^\w{5,10}$/.test(m.id)) return null;
  const animated = m.type === 'video' || m.metadata?.is_animated;
  if (animated) return { type: 'video', url: `https://i.imgur.com/${m.id}.mp4`, ...(!m.metadata?.has_sound && { animation: true }) };
  return typeof m.url === 'string' && isAllowedImgurMedia(m.url) ? { type: 'photo', url: m.url } : null;
}

/** Entries of an album/gallery post. Returns { entries, total, title }. */
export function imgurAlbumMedia(data) {
  const all = (Array.isArray(data?.media) ? data.media : []).map(entryOf).filter(Boolean);
  const title = typeof data?.title === 'string' ? data.title.trim() : '';
  return { entries: all.slice(0, MAX_ITEMS), total: all.length, title: title || null };
}

/** A single image/GIF/video page, read from its meta tags. Returns { entries, title }. */
export function imgurSingleMedia(html) {
  const video = imgurMeta(html, 'twitter:player:stream');
  const image = imgurMeta(html, 'og:image')?.split('?')[0];
  const entries = [];
  if (video && isAllowedImgurMedia(video)) entries.push({ type: 'video', url: video, animation: true });
  else if (image && isAllowedImgurMedia(image)) entries.push({ type: 'photo', url: image });
  const title = imgurMeta(html, 'og:title')?.trim();
  return { entries, title: title && !GENERIC_TITLE.test(title) ? title : null };
}

/** Imgur provider: single images, GIFs/videos (sent as MP4) and albums, read from the public pages. */
export function createImgurProvider({ config, get = httpGet }) {
  return {
    id: 'imgur',
    name: 'Imgur',

    async fetch(detection, dir) {
      const page =
        detection.kind === 'album'
          ? `https://imgur.com/a/${detection.id}`
          : detection.kind === 'gallery'
            ? `https://imgur.com/gallery/${detection.id}`
            : `https://imgur.com/${detection.id}`;
      const { html } = await fetchPage(page, { platform: 'imgur', get });

      const data = detection.kind === 'image' ? null : imgurPostData(html);
      const { entries, total, title } = data ? imgurAlbumMedia(data) : imgurSingleMedia(html);
      if (entries.length === 0) throw new NoMediaError();

      const items = await downloadMediaList(entries, dir, config, { get, isAllowed: isAllowedImgurMedia, total: total ?? entries.length });
      if (title) items.text = title;
      return items;
    },
  };
}
