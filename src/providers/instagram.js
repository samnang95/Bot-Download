import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { httpGet } from '../engines/http.js';
import { NoMediaError } from '../errors/index.js';
import { resolveShortLink as defaultResolve } from '../services/linkResolver.js';
import { downloadImages, downloadVideoAdaptive, reducedNote } from './common/media.js';
import { assemblePost, finishItems } from './common/post.js';

const EXTRACTORS = ['Instagram'];
const MAX_ITEMS = 20; // an Instagram carousel has at most 20 items
const CDN_HOSTS = ['cdninstagram.com', 'fbcdn.net'];
const POST_KINDS = new Set(['post', 'reel', 'video']);

/** Only Instagram's image CDNs over https: the SSRF guard for image URLs (they come from page data). */
export function isAllowedInstagramImage(raw) {
  try {
    const u = new URL(raw);
    return (
      u.protocol === 'https:' && !u.port && !u.username && CDN_HOSTS.some((d) => u.hostname === d || u.hostname.endsWith(`.${d}`))
    );
  } catch {
    return false;
  }
}

/** Canonical URL yt-dlp accepts for any post, reel or video. */
export const canonicalInstagramUrl = (code) => `https://www.instagram.com/p/${code}/`;

function tryParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Find the post object ("xig_polaris_media" → "if_not_gated_logged_out") anywhere in parsed JSON. */
export function findPostMedia(root) {
  const found = [];
  const stack = [root];
  let visits = 0;
  while (stack.length && visits++ < 500_000) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    const media = node.xig_polaris_media?.if_not_gated_logged_out;
    if (media && typeof media === 'object') found.push(media);
    for (const value of Object.values(node)) if (value && typeof value === 'object') stack.push(value);
  }
  return found;
}

/**
 * Read the post data from the pages yt-dlp saved with --write-pages: the logged-out API
 * answer (JSON), or the JSON embedded in the post page (yt-dlp's fallback).
 * Returns the post object for `code` (or the only post found), or null.
 */
export async function readPostMedia(pagesDir, code) {
  const files = await readdir(pagesDir).catch(() => []);
  const found = [];
  for (const name of files.filter((f) => f.endsWith('.dump'))) {
    const text = await readFile(path.join(pagesDir, name), 'utf8').catch(() => '');
    if (!text.includes('xig_polaris_media')) continue;
    const trimmed = text.trim();
    if (trimmed.startsWith('{')) found.push(...findPostMedia(tryParse(trimmed)));
    for (const m of text.matchAll(/<script type="application\/json"[^>]*>([^<]*xig_polaris_media[^<]*)<\/script>/g)) {
      found.push(...findPostMedia(tryParse(m[1])));
    }
  }
  return found.find((m) => m.code === code) ?? (found.length === 1 ? found[0] : null);
}

/** Size an image candidate: known width x height, or the size in its URL ("p1080x1080"), or Infinity for the original. */
function candidateScore(c) {
  if (c.width && c.height) return c.width * c.height;
  let stp = '';
  try {
    stp = new URL(c.url).searchParams.get('stp') ?? '';
  } catch {
    return 0;
  }
  const m = stp.match(/(?:^|_)[ps](\d+)x(\d+)/);
  return m ? Number(m[1]) * Number(m[2]) : Infinity;
}

/** The largest uncropped, allowed image URL of one post item, or null. */
export function bestImageUrl(node) {
  const cands = (node?.image_versions2?.candidates ?? []).filter(
    (c) => typeof c?.url === 'string' && isAllowedInstagramImage(c.url),
  );
  // "c0.240.1440.1440a_..." = cropped to a square for the grid; keep the full picture when possible.
  const cropped = (c) => /^c\d/.test(new URL(c.url).searchParams.get('stp') ?? '');
  const pool = cands.some((c) => !cropped(c)) ? cands.filter((c) => !cropped(c)) : cands;
  const best = pool.sort((a, b) => candidateScore(b) - candidateScore(a))[0];
  if (best) return best.url;
  return typeof node?.display_uri === 'string' && isAllowedInstagramImage(node.display_uri) ? node.display_uri : null;
}

/** The post's items in order: [{ type: 'video' | 'photo', key (the item's code), url? }]. */
export function postItems(media) {
  const nodes = media?.carousel_media?.length ? media.carousel_media : [media];
  return nodes
    .filter((n) => n && typeof n === 'object')
    .slice(0, MAX_ITEMS)
    .map((n) => {
      const isVideo = Number(n.media_type) === 2 || (n.video_versions?.length ?? 0) > 0;
      return isVideo ? { type: 'video', key: n.code } : { type: 'photo', key: n.code, url: bestImageUrl(n) };
    })
    .map((slot, i) => (slot.key ? slot : { ...slot, key: `item${i}` })); // never two photos with no key
}

/**
 * Instagram provider (public posts only, no login):
 * - reels and videos: yt-dlp (your chosen quality, smaller version if too large)
 * - photos and carousels (photos + videos, up to 20): photos read from the post data
 *   yt-dlp downloads, kept in the post's order
 * The post text is returned as items.text for the caption.
 */
export function createInstagramProvider({
  config,
  resolveShortLink = defaultResolve,
  download = (url, dir, opts) => downloadVideoAdaptive(url, dir, config, opts),
  get = httpGet,
}) {
  return {
    id: 'instagram',
    name: 'Instagram',

    /** options.maxHeight: the user's chosen video quality. */
    async fetch(detection, dir, options = {}) {
      const resolved = await resolveShortLink(detection);
      if (!POST_KINDS.has(resolved.kind)) throw new NoMediaError(NOT_A_POST);

      const pagesDir = path.join(dir, 'pages');
      await mkdir(pagesDir, { recursive: true });

      let result = null;
      let downloadError = null;
      try {
        result = await download(canonicalInstagramUrl(resolved.id), dir, {
          extractors: EXTRACTORS,
          maxHeight: options.maxHeight,
          maxItems: MAX_ITEMS,
          skipNoFormats: true, // photos have no video: skip them in yt-dlp, we fetch them below
          writePages: true,
          cwd: pagesDir,
        });
      } catch (err) {
        downloadError = err;
      }

      const videos = result?.items ?? [];
      const media = await readPostMedia(pagesDir, resolved.id);
      if (!media) {
        // No post data (unexpected): send whatever videos yt-dlp got.
        if (downloadError) throw downloadError;
        if (videos.length === 0) throw new NoMediaError();
        return finishItems([...videos], { text: result?.description, reducedNote: noteFor(result, config) });
      }

      const slots = postItems(media);
      const items = await assemblePost({
        slots,
        videos,
        downloadError,
        fetchPhotos: (photoSlots) =>
          downloadImages(
            photoSlots.map((s) => ({ url: s.url, key: s.key })),
            dir,
            { isAllowed: isAllowedInstagramImage, get, headers: { Referer: 'https://www.instagram.com/' }, ffmpegPath: config.ffmpegPath },
          ),
      });
      return finishItems(items, { text: media.caption?.text ?? result?.description, reducedNote: noteFor(result, config) });
    },
  };
}

const noteFor = (result, config) => (result?.reduced ? reducedNote(result.height, config.maxFileSizeBytes) : undefined);

const NOT_A_POST = 'That Instagram link is not a single post, reel or video. Send the link of one post (Share → Copy link).';
