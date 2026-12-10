import { httpGet } from '../engines/http.js';
import { NoMediaError } from '../errors/index.js';
import { downloadMediaList, fetchPage, hostAllowed } from './common/direct.js';

const MEDIA_HOSTS = ['cdninstagram.com', 'fbcdn.net'];
const MAX_ITEMS = 20;

export const isAllowedThreadsMedia = (url) => hostAllowed(url, MEDIA_HOSTS);
export const canonicalThreadsUrl = (code) => `https://www.threads.com/t/${code}`;

/** All JSON blocks of the page (the logged-out page embeds the post data as JSON scripts). */
function jsonBlocks(html) {
  const out = [];
  for (const m of html.matchAll(/<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      out.push(JSON.parse(m[1]));
    } catch {
      // not JSON: skip
    }
  }
  return out;
}

/** The post with this code in the page data (the page also holds replies and related posts). */
export function findThreadsPost(html, code) {
  let found = null;
  const walk = (o, depth) => {
    if (found || !o || typeof o !== 'object' || depth > 60) return;
    if (!Array.isArray(o) && o.code === code && o.image_versions2 !== undefined) {
      found = o;
      return;
    }
    for (const v of Array.isArray(o) ? o : Object.values(o)) walk(v, depth + 1);
  };
  for (const block of jsonBlocks(html)) walk(block, 0);
  return found;
}

const biggest = (list) =>
  (Array.isArray(list) ? list : [])
    .filter((c) => typeof c?.url === 'string' && isAllowedThreadsMedia(c.url))
    .sort((a, b) => (Number(b.width) || 0) - (Number(a.width) || 0))[0] ?? null;

/** One media item: its video if it has one, else its largest image. */
function mediaEntry(m) {
  const video = biggest(m?.video_versions);
  if (video) return { type: 'video', url: video.url };
  const image = biggest(m?.image_versions2?.candidates);
  return image ? { type: 'photo', url: image.url } : null;
}

/** Media of a post in order (carousel items, or the post itself). Returns { entries, total }. */
export function threadsMedia(post) {
  const carousel = Array.isArray(post?.carousel_media) && post.carousel_media.length > 0 ? post.carousel_media : null;
  const sources = carousel ?? [post];
  const entries = sources.map(mediaEntry).filter(Boolean).slice(0, MAX_ITEMS);
  return { entries, total: carousel ? sources.length : entries.length };
}

/**
 * Threads provider (public posts, no login): photos, videos and carousels, read from the
 * post page a logged-out browser gets. The post text becomes the caption.
 */
export function createThreadsProvider({ config, get = httpGet }) {
  return {
    id: 'threads',
    name: 'Threads',

    async fetch(detection, dir) {
      const { html } = await fetchPage(canonicalThreadsUrl(detection.id), { platform: 'threads', get });
      const post = findThreadsPost(html, detection.id);
      if (!post) throw new NoMediaError('error.notFound');
      const { entries, total } = threadsMedia(post);
      if (entries.length === 0) throw new NoMediaError('error.textOnly');

      const items = await downloadMediaList(entries, dir, config, { get, isAllowed: isAllowedThreadsMedia, total });
      const text = post.caption?.text;
      if (typeof text === 'string' && text.trim()) items.text = text.trim();
      return items;
    },
  };
}
