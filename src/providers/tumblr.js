import { httpGet } from '../engines/http.js';
import { NoMediaError } from '../errors/index.js';
import { resolveShortLink as defaultResolve } from '../services/linkResolver.js';
import { downloadMediaList, fetchPage, hostAllowed } from './common/direct.js';

const MEDIA_HOSTS = ['media.tumblr.com'];
const MAX_ITEMS = 20;

export const isAllowedTumblrMedia = (url) => hostAllowed(url, MEDIA_HOSTS);

/** The blog name of a Tumblr post URL: www.tumblr.com/{blog}/{id} or {blog}.tumblr.com/post/{id}. */
export function tumblrBlog(rawUrl) {
  const u = new URL(rawUrl);
  const host = u.hostname.replace(/^www\./, '');
  const blog = host === 'tumblr.com' ? u.pathname.split('/')[1] : host.split('.')[0];
  return /^[\w-]{1,64}$/.test(blog ?? '') ? blog : null;
}

export const canonicalTumblrUrl = (blog, id) => `https://www.tumblr.com/${blog}/${id}`;

/** The page's state JSON (the logged-out page has the post in it, in Tumblr's block format). */
export function tumblrState(html) {
  const m = html.match(/<script[^>]*id="___INITIAL_STATE___"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

export function findTumblrPost(state, id) {
  let found = null;
  const walk = (o, depth) => {
    if (found || !o || typeof o !== 'object' || depth > 40) return;
    if (!Array.isArray(o) && String(o.id) === String(id) && Array.isArray(o.content)) {
      found = o;
      return;
    }
    for (const v of Array.isArray(o) ? o : Object.values(o)) walk(v, depth + 1);
  };
  walk(state, 0);
  return found;
}

/** All content blocks: the reblogged originals (trail) first, then what this post added. */
const blocksOf = (post) => [...(post.trail ?? []).flatMap((t) => (Array.isArray(t?.content) ? t.content : [])), ...post.content];

const isGif = (m) => m?.type === 'image/gif' || Boolean(m?.poster) || /\.gifv?(?:$|\?)/i.test(m?.url ?? '');

/** Media entries in order: images (GIFs as animations) and Tumblr-hosted videos. Returns { entries, total }. */
export function tumblrMedia(post) {
  const all = [];
  for (const b of blocksOf(post)) {
    if (b?.type === 'image' && Array.isArray(b.media)) {
      // media is sorted biggest first; [0] is the original size
      const best = b.media.find((m) => typeof m?.url === 'string' && isAllowedTumblrMedia(m.url));
      if (best) all.push({ type: isGif(best) ? 'gif' : 'photo', url: best.url });
    } else if (b?.type === 'video' && typeof b.media?.url === 'string' && isAllowedTumblrMedia(b.media.url)) {
      all.push({ type: 'video', url: b.media.url });
    }
  }
  return { entries: all.slice(0, MAX_ITEMS), total: all.length };
}

/** Caption text: the text blocks, joined. */
export function tumblrText(post) {
  const text = blocksOf(post)
    .filter((b) => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text.trim())
    .filter(Boolean)
    .join('\n');
  return text || null;
}

/** Tumblr provider (public posts, no login): images, GIFs and videos, reblogs included. */
export function createTumblrProvider({ config, get = httpGet, resolveShortLink = defaultResolve }) {
  return {
    id: 'tumblr',
    name: 'Tumblr',

    async fetch(detection, dir) {
      const resolved = await resolveShortLink(detection);
      const blog = tumblrBlog(resolved.url);
      if (!blog || resolved.kind !== 'post') throw new NoMediaError('error.notFound');

      const { html } = await fetchPage(canonicalTumblrUrl(blog, resolved.id), { platform: 'tumblr', get });
      const post = findTumblrPost(tumblrState(html), resolved.id);
      if (!post) throw new NoMediaError('error.notFound');
      const { entries, total } = tumblrMedia(post);
      if (entries.length === 0) throw new NoMediaError('error.textOnly');

      const items = await downloadMediaList(entries, dir, config, { get, isAllowed: isAllowedTumblrMedia, total });
      const text = tumblrText(post);
      if (text) items.text = text;
      return items;
    },
  };
}
