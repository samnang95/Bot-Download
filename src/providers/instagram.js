import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { httpGet } from '../engines/http.js';
import { NoMediaError, PrivateContentError } from '../errors/index.js';
import { resolveShortLink as defaultResolve } from '../services/linkResolver.js';
import { downloadImages, downloadVideoAdaptive, downloadWithYtDlp, reducedNote } from './common/media.js';
import { assemblePost, finishItems } from './common/post.js';
import { downloadMediaList } from './common/direct.js';

const EXTRACTORS = ['Instagram'];
const MAX_ITEMS = 20;
const CDN_HOSTS = ['cdninstagram.com', 'fbcdn.net'];
const POST_KINDS = new Set(['post', 'reel', 'video']);
// Stories and highlights: only with a login.
const STORY_KINDS = new Set(['story', 'stories', 'highlight']);
const MAX_STORY_ITEMS = 30;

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

export const canonicalInstagramUrl = (code) => `https://www.instagram.com/p/${code}/`;

function tryParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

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

export function bestImageUrl(node) {
  const cands = (node?.image_versions2?.candidates ?? []).filter(
    (c) => typeof c?.url === 'string' && isAllowedInstagramImage(c.url),
  );
  const cropped = (c) => /^c\d/.test(new URL(c.url).searchParams.get('stp') ?? '');
  const pool = cands.some((c) => !cropped(c)) ? cands.filter((c) => !cropped(c)) : cands;
  const best = pool.sort((a, b) => candidateScore(b) - candidateScore(a))[0];
  if (best) return best.url;
  return typeof node?.display_uri === 'string' && isAllowedInstagramImage(node.display_uri) ? node.display_uri : null;
}

export function postItems(media) {
  const nodes = media?.carousel_media?.length ? media.carousel_media : [media];
  return nodes
    .filter((n) => n && typeof n === 'object')
    .slice(0, MAX_ITEMS)
    .map((n) => {
      const isVideo = Number(n.media_type) === 2 || (n.video_versions?.length ?? 0) > 0;
      return isVideo ? { type: 'video', key: n.code } : { type: 'photo', key: n.code, url: bestImageUrl(n) };
    })
    .map((slot, i) => (slot.key ? slot : { ...slot, key: `item${i}` }));
}

export function createInstagramProvider({
  config,
  resolveShortLink = defaultResolve,
  download = (url, dir, opts) => downloadVideoAdaptive(url, dir, config, opts),
  readStory = (url, dir, opts) => downloadWithYtDlp(url, dir, config, opts),
  get = httpGet,
}) {
  /**
   * A story (or all current stories of a user, or a highlight). yt-dlp only reads the data with
   * the login (its answers are saved as pages); the files come from the CDN, in order.
   */
  async function fetchStory(resolved, dir, options) {
    if (!options.login) throw new PrivateContentError({ key: 'link.loginRequired', params: { platform: 'Instagram' } });
    const pagesDir = path.join(dir, 'pages');
    await mkdir(pagesDir, { recursive: true });
    let readError = null;
    try {
      await readStory(storyUrl(resolved.url), dir, {
        extractors: ['instagram:story'],
        writePages: true,
        skipDownload: true,
        skipNoFormats: true,
        maxItems: 100,
        cwd: pagesDir,
        cookies: options.login.file,
      });
    } catch (err) {
      readError = err;
    }
    const entries = storyEntries(await readStoryItems(pagesDir, resolved.kind === 'story' ? resolved.id : null));
    if (entries.length === 0) throw readError ?? new NoMediaError();
    return downloadMediaList(entries.slice(0, MAX_STORY_ITEMS), dir, config, {
      get,
      isAllowed: isAllowedInstagramImage,
      total: entries.length,
    });
  }

  return {
    id: 'instagram',
    name: 'Instagram',
    async fetch(detection, dir, options = {}) {
      const resolved = await resolveShortLink(detection);
      if (STORY_KINDS.has(resolved.kind)) return fetchStory(resolved, dir, options);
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
          skipNoFormats: true,
          writePages: true,
          cwd: pagesDir,
          cookies: options.login?.file,
        });
      } catch (err) {
        downloadError = err;
      }

      const videos = result?.items ?? [];
      const media = await readPostMedia(pagesDir, resolved.id);
      if (!media) {
        if (downloadError) throw downloadError;
        if (videos.length === 0) throw new NoMediaError();
        return finishItems([...videos], { text: result?.description, reducedNote: noteFor(result, config) });
      }

      const slots = postItems(media);
      const items = await assemblePost({
        slots,
        videos,
        downloadError,
        fetchPhotos: (photoSlots) => downloadImages(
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
const NOT_A_POST = 'error.notAPost.instagram';

/** The story page URL from the link (its path was checked by the detector). */
export function storyUrl(rawUrl) {
  const u = new URL(rawUrl);
  return `https://www.instagram.com${u.pathname.replace(/\/?$/, '/')}`;
}

/**
 * Story items from the saved API answers: objects with pk, taken_at and image_versions2,
 * in the order they appear (the story's order). storyId: keep only that one story.
 */
export async function readStoryItems(pagesDir, storyId = null) {
  const names = (await readdir(pagesDir).catch(() => [])).filter((n) => n.endsWith('.dump')).sort();
  const items = [];
  const seen = new Set();
  for (const name of names) {
    const data = tryParse(await readFile(path.join(pagesDir, name), 'utf8').catch(() => ''));
    if (!data) continue;
    const stack = [data];
    let visits = 0;
    while (stack.length && visits++ < 500_000) {
      const node = stack.shift();
      if (!node || typeof node !== 'object') continue;
      if (!Array.isArray(node) && node.pk != null && node.taken_at != null && node.image_versions2) {
        const pk = String(node.pk);
        if (!seen.has(pk)) {
          seen.add(pk);
          items.push(node);
        }
        continue;
      }
      for (const v of Array.isArray(node) ? node : Object.values(node)) if (v && typeof v === 'object') stack.push(v);
    }
  }
  return storyId ? items.filter((it) => String(it.pk) === String(storyId)) : items;
}

const biggest = (list) =>
  (Array.isArray(list) ? list : [])
    .filter((c) => typeof c?.url === 'string' && isAllowedInstagramImage(c.url))
    .sort((a, b) => (Number(b.width) || 0) - (Number(a.width) || 0))[0] ?? null;

/** Download entries for story items: the video if there is one, else the largest image. */
export function storyEntries(items) {
  return items
    .map((it) => {
      const video = biggest(it.video_versions);
      if (video) return { type: 'video', url: video.url };
      const image = biggest(it.image_versions2?.candidates);
      return image ? { type: 'photo', url: image.url } : null;
    })
    .filter(Boolean);
}
