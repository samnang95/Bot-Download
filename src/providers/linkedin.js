import { httpGet } from '../engines/http.js';
import { NoMediaError } from '../errors/index.js';
import { resolveShortLink as defaultResolve } from '../services/linkResolver.js';
import { downloadMediaList, fetchPage, hostAllowed } from './common/direct.js';
import { addNote } from '../i18n/index.js';
import { reducedNote } from './common/media.js';

const MEDIA_HOSTS = ['licdn.com'];

export const isAllowedLinkedInMedia = (url) => hostAllowed(url, MEDIA_HOSTS);

const decode = (s) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');

/**
 * The main post's part of the page: from its card to its reactions bar. The rest of the page
 * (comments, "more posts") has other images we must not send.
 */
export function mainCard(html) {
  const start = html.indexOf('main-feed-activity-card');
  if (start < 0) return null;
  const end = html.indexOf('data-test-id="social-actions__', start);
  return html.slice(start, end > start ? end : undefined);
}

/** Post text: the commentary paragraph without tags (links keep their visible text). */
export function linkedInText(card) {
  const m = card.match(/<p[^>]*data-test-id="main-feed-activity-card__commentary"[^>]*>([\s\S]*?)<\/p>/);
  if (!m) return null;
  const text = decode(m[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
    .replace(/[ \t]+\n/g, '\n')
    .trim();
  return text || null;
}

/** The post's video: the best of its MP4 versions, the others (smaller first-best order) as fallbacks. */
export function linkedInVideo(card) {
  const m = card.match(/data-sources="([^"]+)"/);
  if (!m) return null;
  let sources;
  try {
    sources = JSON.parse(decode(m[1]));
  } catch {
    return null;
  }
  const urls = (Array.isArray(sources) ? sources : [])
    .filter((s) => typeof s?.src === 'string' && isAllowedLinkedInMedia(s.src) && /mp4/i.test(s.type ?? 'mp4'))
    .sort((a, b) => (Number(b['data-bitrate']) || 0) - (Number(a['data-bitrate']) || 0))
    .map((s) => s.src);
  return urls.length ? { type: 'video', url: urls[0], fallbacks: urls.slice(1) } : null;
}

/**
 * The post's images, in order. Logged-out visitors see only the first few: a "+N" badge
 * says how many more there are. Returns { entries, total }.
 */
export function linkedInImages(card) {
  const list = card.match(/data-test-id="feed-images-content"[\s\S]*?<\/ul>/)?.[0];
  if (!list) return { entries: [], total: 0 };
  const entries = [...list.matchAll(/<img[^>]*data-delayed-url="([^"]+)"/g)]
    .map((m) => decode(m[1]))
    .filter(isAllowedLinkedInMedia)
    .map((url) => ({ type: 'photo', url }));
  const more = Number(list.match(/data-test-id="feed-images-content__overlay"[^>]*>\s*\+(\d+)\s*</)?.[1] ?? 0);
  return { entries, total: entries.length + more };
}

/** LinkedIn provider (public posts, no login): the post's video, or its images. */
export function createLinkedInProvider({ config, get = httpGet, resolveShortLink = defaultResolve }) {
  return {
    id: 'linkedin',
    name: 'LinkedIn',

    async fetch(detection, dir) {
      const resolved = await resolveShortLink(detection);
      const { html } = await fetchPage(resolved.url, { platform: 'linkedin', get });
      const card = mainCard(html);
      if (!card) throw new NoMediaError('error.notFound');

      const video = linkedInVideo(card);
      const { entries, total } = video ? { entries: [video], total: 1 } : linkedInImages(card);
      if (entries.length === 0) throw new NoMediaError('error.linkedin.noMedia');

      const items = await downloadMediaList(entries, dir, config, { get, isAllowed: isAllowedLinkedInMedia, total });
      const text = linkedInText(card);
      if (text) items.text = text;
      if (items[0]?.smaller && items[0].sourceRes) addNote(items, reducedNote(items[0].sourceRes, config.maxFileSizeBytes));
      return items;
    },
  };
}
