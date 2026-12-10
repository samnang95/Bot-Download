import { httpGet } from '../engines/http.js';
import { NoMediaError } from '../errors/index.js';
import { resolveShortLink as defaultResolve } from '../services/linkResolver.js';
import { downloadMediaList, fetchPage, hostAllowed } from './common/direct.js';

const MEDIA_HOSTS = ['sc-cdn.net', 'snapchat.com'];
const MAX_ITEMS = 30;

export const isAllowedSnapchatMedia = (url) => hostAllowed(url, MEDIA_HOSTS);

/** schema.org blocks of the page. */
function ldJson(html) {
  const out = [];
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try {
      out.push(JSON.parse(m[1]));
    } catch {
      // skip
    }
  }
  return out;
}

/** The Spotlight video of this page (the page also lists other Spotlights): { url, text } or null. */
export function spotlightVideo(html, id) {
  const videos = ldJson(html).filter((j) => j?.['@type'] === 'VideoObject' && typeof j.contentUrl === 'string');
  const own = videos.find((v) => String(v.mainEntityOfPage?.['@id'] ?? '').includes(id)) ?? null;
  if (!own || !isAllowedSnapchatMedia(own.contentUrl)) return null;
  const text = [own.name, own.description].find((s) => typeof s === 'string' && s.trim() && s.trim() !== 'Spotlight Snap');
  return { url: own.contentUrl, text: text?.trim() ?? null };
}

/** The page's streamed data (Next.js), as one string. */
export function streamData(html) {
  let out = '';
  for (const m of html.matchAll(/self\.__next_f\.push\((\[[\s\S]*?\])\)<\/script>/g)) {
    try {
      const chunk = JSON.parse(m[1]);
      if (typeof chunk[1] === 'string') out += chunk[1];
    } catch {
      // skip
    }
  }
  return out;
}

/**
 * The snaps of a public Story / Highlight page, in order: [{ type, url }].
 * The page plays one sequence; its items are { kind: video|image, id, src }.
 */
export function storySnaps(html) {
  const data = streamData(html);
  const start = data.indexOf('"sequence":{"items":[');
  if (start < 0) return [];
  const seq = data.slice(start);
  const snaps = [];
  const seen = new Set();
  for (const m of seq.matchAll(/\{"kind":"(video|image)","id":"([\w-]+)","src":"((?:[^"\\]|\\.)*)"/g)) {
    if (seen.has(m[2])) break; // the sequence repeats further on: stop at the first repeat
    seen.add(m[2]);
    let url;
    try {
      url = JSON.parse(`"${m[3]}"`);
    } catch {
      continue;
    }
    if (isAllowedSnapchatMedia(url)) snaps.push({ type: m[1] === 'video' ? 'video' : 'photo', url });
  }
  return snaps;
}

/** Snapchat provider (public content, no login): Spotlight videos and public Stories / Highlights. */
export function createSnapchatProvider({ config, get = httpGet, resolveShortLink = defaultResolve }) {
  return {
    id: 'snapchat',
    name: 'Snapchat',

    async fetch(detection, dir) {
      const resolved = await resolveShortLink(detection);
      if (resolved.kind === 'profile') throw new NoMediaError('error.snapchat.profile');
      const { html } = await fetchPage(resolved.url, { platform: 'snapchat', get });

      if (resolved.kind === 'spotlight') {
        const video = spotlightVideo(html, resolved.id);
        if (!video) throw new NoMediaError('error.notFound');
        const items = await downloadMediaList([{ type: 'video', url: video.url }], dir, config, { get, isAllowed: isAllowedSnapchatMedia });
        if (video.text) items.text = video.text;
        return items;
      }

      const snaps = storySnaps(html);
      if (snaps.length === 0) throw new NoMediaError('error.notFound');
      return downloadMediaList(snaps.slice(0, MAX_ITEMS), dir, config, { get, isAllowed: isAllowedSnapchatMedia, total: snaps.length });
    },
  };
}
