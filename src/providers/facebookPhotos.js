import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { httpGet } from '../engines/http.js';
import { checkRedirect } from '../services/linkResolver.js';
import { DownloadError, DownloadTimeoutError, MediaTooLargeError, NoMediaError, PrivateContentError } from '../errors/index.js';

export const MAX_PHOTOS = 30; // sent as up to 3 Telegram albums of 10
const MAX_PAGE_BYTES = 4 * 1024 * 1024;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024; // Telegram's sendPhoto limit
const FULL_SIZE_MIN = 1000; // px on the long side; smaller candidates get upgraded via the photo page
const IMAGE_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

/**
 * Only Facebook's own image CDN, over https.
 * This is the SSRF guard for image downloads: URLs come from page content.
 */
export function isAllowedImageUrl(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.port && !u.username && /(^|\.)fbcdn\.net$/.test(u.hostname);
  } catch {
    return false;
  }
}

// Post photos live under t39.30808-6; profile pictures under t39.30808-1.
const isPostPhoto = (uri) => /\/t39\.30808-6\//.test(uri);
// Same photo at different sizes keeps the same file name, e.g. "934514514_1945785723259364_6976450253117451040_n".
export const photoKeyOf = (uri) => uri.match(/\/(\d+_\d+_\d+_[a-z])\.\w+/)?.[1] ?? uri.split('?')[0];
const longSide = (p) => Math.max(p.width, p.height);

/** Parse the JSON object that starts at `start` (a "{"). Returns { obj, end } or null. */
function readJsonObject(html, start) {
  let depth = 0;
  let inString = false;
  for (let i = start; i < html.length && i - start < 4000; i++) {
    const c = html[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try {
        return { obj: JSON.parse(html.slice(start, i + 1)), end: i + 1 };
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * In Facebook's page data a photo looks like
 *   {"__typename":"Photo","image":{...},"viewer_image":{...},"__isMedia":"Photo",...,"id":"<fbid>"}
 * (or "__isNode":"Photo"), so the photo's real ID (fbid) is the first "id" after its image objects.
 * Only objects typed as Photo get an fbid; video thumbnails never do.
 */
const FBID_AFTER = /^[^]{0,1500}?"__is(?:Media|Node)":"Photo"[^]{0,300}?"id":"(\d+)"/;

function collect(html, key) {
  const out = [];
  const needle = `"${key}":{`;
  for (let i = html.indexOf(needle); i !== -1; i = html.indexOf(needle, i + needle.length)) {
    const parsed = readJsonObject(html, i + needle.length - 1);
    if (!parsed || typeof parsed.obj.uri !== 'string') continue;
    const fbid = html.slice(parsed.end, parsed.end + 1800).match(FBID_AFTER)?.[1] ?? null;
    out.push({ url: parsed.obj.uri, width: parsed.obj.width ?? 0, height: parsed.obj.height ?? 0, fbid });
  }
  return out;
}

/**
 * Find the photos in a page's HTML, one entry per photo (best quality seen), in page order.
 * Sources: "viewer_image" (full size), "image" (post photos only), og:image (preview).
 * Each entry: { key, fbid, url, width, height } (fbid null and width/height 0 when unknown).
 */
export function extractPhotoUrls(html) {
  const candidates = [...collect(html, 'viewer_image'), ...collect(html, 'image')];
  const og = readMeta(html, 'og:image');
  if (og) candidates.push({ url: og, width: 0, height: 0, fbid: null });

  const byKey = new Map();
  for (const p of candidates) {
    if (!isAllowedImageUrl(p.url) || !isPostPhoto(p.url)) continue;
    const key = photoKeyOf(p.url);
    const prev = byKey.get(key);
    const fbid = p.fbid ?? prev?.fbid ?? null;
    if (!prev || longSide(p) > longSide(prev)) byKey.set(key, { key, ...p, fbid });
    else if (!prev.fbid && fbid) prev.fbid = fbid;
  }
  return [...byKey.values()];
}

/** How many photos the post says it has, and the token of its photo set (album). */
export function readPostInfo(html) {
  const counts = [...html.matchAll(/"\w*subattachments":\{"count":(\d+)/g)].map((m) => Number(m[1]));
  const token = html.match(/"mediaset_token":"([\w.-]+)"/)?.[1] ?? null;
  return { total: counts.length ? Math.max(...counts) : 0, setToken: token };
}

/** Photo IDs linked from a photo set page, in order. */
export function extractSetPhotoIds(html) {
  return [...new Set([...html.matchAll(/photo(?:\.php)?\\?\/\?fbid=(\d+)/g)].map((m) => m[1]))];
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function readMeta(html, property) {
  const raw = html.match(new RegExp(`<meta property="${property}" content="([^"]*)"`))?.[1];
  return raw === undefined ? null : decodeEntities(raw);
}

/** The post's text as Facebook shows it in link previews (may be shortened). */
export function readPostText(html) {
  return readMeta(html, 'og:description')?.trim() || null;
}

/** Wrap httpGet so every request also respects one overall deadline for the whole job. */
function withBudget(get, budgetMs) {
  const until = Date.now() + budgetMs;
  return (url, opts = {}) => {
    const left = until - Date.now();
    if (left <= 0) return Promise.reject(new DownloadTimeoutError());
    return get(url, { ...opts, deadlineMs: Math.min(opts.deadlineMs ?? 30_000, left) });
  };
}

/** Load a Facebook page (logged out), following redirects only within Facebook. */
export async function fetchPostPage(url, { maxHops = 5, get = httpGet } = {}) {
  let current = url;
  for (let hop = 0; hop <= maxHops; hop++) {
    let res;
    try {
      res = await get(current, { maxBytes: MAX_PAGE_BYTES });
    } catch (err) {
      if (err instanceof DownloadTimeoutError || err.timedOut) throw new DownloadTimeoutError();
      throw new DownloadError('page request failed', { cause: err });
    }
    if (res.status >= 300 && res.status < 400 && res.location) {
      current = checkRedirect(res.location, current, 'facebook').url;
      continue;
    }
    if (res.status === 404 || res.status === 410) throw new NoMediaError();
    if (res.status !== 200) throw new DownloadError(`page status ${res.status}`);
    const html = res.body.toString('utf8');
    if (/id="login_form"/.test(html) && !/"(viewer_)?image":/.test(html)) throw new PrivateContentError();
    return html;
  }
  throw new DownloadError('too many redirects');
}

/** Full-size version of one photo from its own public photo page; null if unavailable. */
async function fetchFullSize(fbid, deps) {
  try {
    const html = await fetchPostPage(`https://www.facebook.com/photo.php?fbid=${fbid}`, deps);
    const photos = extractPhotoUrls(html);
    return photos.find((p) => p.fbid === fbid) ?? (photos.length === 1 ? photos[0] : null);
  } catch (err) {
    if (err instanceof DownloadTimeoutError) throw err;
    return null; // keep the smaller version we already have
  }
}

const setUrl = (token) => `https://www.facebook.com/media/set/?set=${encodeURIComponent(token)}&type=3`;

/** Add the photos of a set (album) page to slots, after the ones already there. */
function addSetPhotos(slots, setHtml) {
  const setPhotos = new Map(extractPhotoUrls(setHtml).filter((p) => p.fbid).map((p) => [p.fbid, p]));
  for (const fbid of extractSetPhotoIds(setHtml)) {
    if (!slots.some((s) => s.fbid === fbid)) slots.push({ fbid, photo: setPhotos.get(fbid) ?? null });
  }
  // Photos typed on the page but not linked (rare): keep them too.
  for (const [fbid, photo] of setPhotos) if (!slots.some((s) => s.fbid === fbid)) slots.push({ fbid, photo });
}

const CONCURRENCY = 4; // parallel requests to Facebook per job: fast, but polite

/** Like Promise.all(items.map(fn)) with at most `limit` running at once; keeps order. */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    // After one failure, stop starting new items (the job is failing anyway).
    while (!failed && next < items.length) {
      const i = next++;
      try {
        results[i] = await fn(items[i], i);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Pick the best available version of each slot, upgrading small ones from their photo page. */
async function finalizeSlots(slots, deps) {
  const photos = await mapLimit(slots.slice(0, MAX_PHOTOS), CONCURRENCY, async (slot) => {
    const photo = slot.photo;
    if ((!photo || longSide(photo) < FULL_SIZE_MIN) && slot.fbid) return (await fetchFullSize(slot.fbid, deps)) ?? photo;
    return photo;
  });
  return photos.filter(Boolean);
}

/**
 * Work out which photos of a post to send, best quality available:
 * - photos found on the post page, in order
 * - if the post has more photos than shown, the rest from its photo set page
 * - small versions are upgraded from each photo's own page
 * typedOnly: keep only objects Facebook marks as Photo (used when the post also has a video,
 * so its thumbnail is never sent as a photo).
 * Returns { photos, total }.
 */
export async function planPhotos(postHtml, deps = {}, { typedOnly = false } = {}) {
  let found = extractPhotoUrls(postHtml);
  if (typedOnly) found = found.filter((p) => p.fbid);
  const slots = found.map((photo) => ({ fbid: photo.fbid, photo }));
  const { total, setToken } = readPostInfo(postHtml);

  if (total > slots.length && setToken && slots.length < MAX_PHOTOS) {
    try {
      addSetPhotos(slots, await fetchPostPage(setUrl(setToken), deps));
    } catch (err) {
      if (err instanceof DownloadTimeoutError) throw err;
      // The set page is optional: send what we have.
    }
  }

  return { photos: await finalizeSlots(slots, deps), total: Math.max(total, slots.length) };
}

/**
 * Facebook sometimes serves logged-out visitors a lighter page: fewer photos, or only the
 * og:image preview without any photo data (so no photo has an fbid).
 * Small photos that DO have an fbid were already upgraded via their photo pages; a retry
 * can't make them bigger, so they don't count.
 */
function looksIncomplete({ photos, total }) {
  if (photos.length === 0 || photos.length < Math.min(total, MAX_PHOTOS)) return true;
  return photos.every((p) => !p.fbid);
}

/** Download photos into dir. Returns [{ type: 'photo', path, size }]. */
export async function downloadPhotos(photos, dir, { get = httpGet } = {}) {
  const results = await mapLimit(photos, CONCURRENCY, async (photo, i) => {
    if (!isAllowedImageUrl(photo.url)) return null;
    let res;
    try {
      res = await get(photo.url, { maxBytes: MAX_PHOTO_BYTES, headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'image/*' } });
    } catch (err) {
      if (err.tooLarge) throw new MediaTooLargeError(MAX_PHOTO_BYTES);
      if (err instanceof DownloadTimeoutError || err.timedOut) throw new DownloadTimeoutError();
      throw new DownloadError('photo download failed', { cause: err });
    }
    const ext = IMAGE_TYPES[res.contentType.split(';')[0].trim()];
    if (res.status !== 200 || !ext || res.body.length === 0) return null;
    const file = path.join(dir, `photo-${String(i + 1).padStart(2, '0')}${ext}`);
    await writeFile(file, res.body);
    return { type: 'photo', path: file, size: res.body.length };
  });
  return results.filter(Boolean);
}

async function downloadPlan(plan, text, dir, deps) {
  if (plan.photos.length === 0) throw new NoMediaError();
  const items = await downloadPhotos(plan.photos, dir, deps);
  if (items.length === 0) throw new NoMediaError();
  if (plan.total > items.length) items.note = `${items.length} of ${plan.total} photos`;
  if (text) items.text = text;
  return items;
}

/**
 * Public photos of a Facebook post, downloaded into dir.
 * Returns the items array, with optional items.text (post text) and items.note ("10 of 15 photos").
 * options.typedOnly: see planPhotos.
 */
export async function fetchFacebookPhotos(postUrl, dir, { budgetMs = 120_000, get = httpGet, typedOnly = false, ...rest } = {}) {
  const deps = { ...rest, get: withBudget(get, budgetMs) };
  let html;
  try {
    html = await fetchPostPage(postUrl, deps);
  } catch (err) {
    // Facebook randomly shows logged-out visitors a login wall even for public posts.
    if (!(err instanceof PrivateContentError)) throw err;
    html = await fetchPostPage(postUrl, deps);
  }
  let plan = await planPhotos(html, deps, { typedOnly });

  // With a video already found (typedOnly), photos are optional: don't spend a retry on them.
  if (!typedOnly && looksIncomplete(plan)) {
    // One retry: a second request often gets the full page.
    try {
      const html2 = await fetchPostPage(postUrl, deps);
      const plan2 = await planPhotos(html2, deps, { typedOnly });
      if (plan2.photos.length > plan.photos.length) [html, plan] = [html2, plan2];
    } catch (err) {
      if (err instanceof DownloadTimeoutError) throw err;
    }
  }
  return downloadPlan(plan, readPostText(html), dir, deps);
}

/** All photos of a public album (/media/set/?set=...), up to MAX_PHOTOS. */
export async function fetchFacebookAlbum(albumUrl, dir, { budgetMs = 120_000, get = httpGet, ...rest } = {}) {
  const deps = { ...rest, get: withBudget(get, budgetMs) };
  const html = await fetchPostPage(albumUrl, deps);
  const slots = [];
  addSetPhotos(slots, html);
  const photos = await finalizeSlots(slots, deps);
  return downloadPlan({ photos, total: slots.length }, readMeta(html, 'og:title'), dir, deps);
}
