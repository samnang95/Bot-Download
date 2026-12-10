import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { httpGet } from '../engines/http.js';
import { NoMediaError, PrivateContentError } from '../errors/index.js';
import { resolveShortLink as defaultResolve } from '../services/linkResolver.js';
import { downloadImages, downloadVideoAdaptive, reducedNote } from './common/media.js';
import { assemblePost, finishItems } from './common/post.js';

const EXTRACTORS = ['twitter'];
const MAX_ITEMS = 8;
const IMAGE_HOST = 'pbs.twimg.com';

export function isAllowedXImage(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.port && !u.username && u.hostname === IMAGE_HOST;
  } catch {
    return false;
  }
}

export const canonicalXUrl = (id) => `https://x.com/i/status/${id}`;

const unwrap = (r) => (r?.__typename === 'TweetWithVisibilityResults' ? r.tweet : r);

export async function readTweet(pagesDir, id) {
  const files = await readdir(pagesDir).catch(() => []);
  let unavailable = false;
  for (const name of files.filter((f) => f.endsWith('.dump'))) {
    const text = await readFile(path.join(pagesDir, name), 'utf8').catch(() => '');
    if (!text.includes('"tweetResult"')) continue;
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      continue;
    }
    const tweet = unwrap(data?.data?.tweetResult?.result);
    if (tweet?.legacy && String(tweet.rest_id ?? id) === String(id)) return { tweet };
    unavailable = true;
  }
  return unavailable ? { unavailable: true } : null;
}

export function originalPhotoUrl(url) {
  if (typeof url !== 'string' || !isAllowedXImage(url)) return null;
  const m = url.match(/^(https:\/\/pbs\.twimg\.com\/media\/[\w-]+)\.(jpe?g|png|webp)$/);
  if (!m) return url;
  const format = m[2] === 'jpeg' ? 'jpg' : m[2];
  return `${m[1]}?format=${format}&name=orig`;
}

const mediaOf = (tweet) => tweet?.legacy?.extended_entities?.media ?? [];

export function tweetSlots(tweet) {
  let media = mediaOf(tweet);
  if (media.length === 0) media = mediaOf(unwrap(tweet?.quoted_status_result?.result));
  return media
    .map((m, i) => ({ m, index: i + 1 })) // position in the post: what yt-dlp's /video/N counts
    .filter(({ m }) => m && typeof m === 'object' && m.id_str)
    .slice(0, MAX_ITEMS)
    .map(({ m, index }) => {
      if (m.type === 'photo') return { type: 'photo', key: m.id_str, index, url: originalPhotoUrl(m.media_url_https) };
      return { type: 'video', key: m.id_str, index, ...(m.type === 'animated_gif' && { animation: true }) };
    });
}

const decodeEntities = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export function tweetText(tweet) {
  const legacy = tweet?.legacy ?? {};
  const note = tweet?.note_tweet?.note_tweet_results?.result;
  let text = typeof note?.text === 'string' ? note.text : legacy.full_text;
  if (typeof text !== 'string') return null;
  const range = legacy.display_text_range;
  if (text === legacy.full_text && Array.isArray(range) && range.length === 2 && range.every(Number.isInteger)) {
    text = Array.from(text).slice(range[0], range[1]).join('');
  }

  const remove = new Set([...mediaOf(tweet).map((m) => m.url), legacy.quoted_status_permalink?.url].filter(Boolean));
  for (const u of remove) text = text.split(u).join('');
  const urls = [...(legacy.entities?.urls ?? []), ...(note?.entity_set?.urls ?? [])];
  for (const u of urls) if (u?.url && u.expanded_url) text = text.split(u.url).join(u.expanded_url);
  return decodeEntities(text).trim() || null;
}

export function createXProvider({
  config,
  resolveShortLink = defaultResolve,
  download = (url, dir, opts) => downloadVideoAdaptive(url, dir, config, opts),
  get = httpGet,
}) {
  return {
    id: 'x',
    name: 'X',

    async fetch(detection, dir, options = {}) {
      const resolved = await resolveShortLink(detection);
      if (resolved.kind !== 'post') throw new NoMediaError(NOT_A_POST);
      const pagesDir = path.join(dir, 'pages');
      await mkdir(pagesDir, { recursive: true });
      let result = null;
      let downloadError = null;
      try {
        result = await download(canonicalXUrl(resolved.id), dir, {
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

      const found = await readTweet(pagesDir, resolved.id);
      if (found?.unavailable) {
        if (downloadError instanceof PrivateContentError) throw new PrivateContentError({ key: UNAVAILABLE });
        throw new NoMediaError(UNAVAILABLE);
      }
      if (!found) {
        if (downloadError) throw downloadError;
        const videos = result?.items ?? [];
        if (videos.length === 0) throw new NoMediaError();
        return finishItems([...videos], { text: result?.description, reducedNote: noteFor(result, config) });
      }

      const slots = tweetSlots(found.tweet);
      if (slots.length === 0) throw new NoMediaError(NO_MEDIA);

      const videos = [...(result?.items ?? [])];
      const reducedHeights = result?.reduced ? [result.height] : [];
      if (result?.skippedTooLarge) {
        const missing = slots.filter((s) => s.type === 'video' && !s.animation && !videos.some((v) => fileOf(v, s.key)));
        for (const slot of missing) {
          try {
            const one = await download(`${canonicalXUrl(resolved.id)}/video/${slot.index}`, path.join(dir, `item-${slot.index}`), {
              extractors: EXTRACTORS,
              maxHeight: options.maxHeight,
              noPlaylist: true,
              cookies: options.login?.file,
            });
            videos.push(...one.items);
            if (one.reduced) reducedHeights.push(one.height);
          } catch {
          }
        }
      }

      const items = await assemblePost({
        slots,
        videos,
        downloadError,
        keepUnmatched: false,
        fetchPhotos: (photoSlots) => downloadImages(
            photoSlots.map((s) => ({ url: s.url, key: s.key })),
            dir,
            { isAllowed: isAllowedXImage, get, ffmpegPath: config.ffmpegPath },
          ),
      });
      const reduced = reducedHeights.length ? reducedNote(Math.min(...reducedHeights), config.maxFileSizeBytes) : undefined;
      return finishItems(items, { text: tweetText(found.tweet), reducedNote: reduced });
    },
  };
}

const fileOf = (video, key) => path.basename(video.path).startsWith(`${key}.`);
const noteFor = (result, config) => (result?.reduced ? reducedNote(result.height, config.maxFileSizeBytes) : undefined);
const NOT_A_POST = 'error.notAPost.x';
const NO_MEDIA = 'error.x.noMedia';
const UNAVAILABLE = 'error.x.unavailable';
