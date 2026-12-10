import { addNote, note } from '../i18n/index.js';
import { httpGet } from '../engines/http.js';
import { checkRedirect } from '../services/linkResolver.js';
import { DownloadError, DownloadTimeoutError, NoMediaError, PrivateContentError } from '../errors/index.js';
import { mapLimit } from '../utils/mapLimit.js';
import { downloadImages } from './common/media.js';

export const MAX_PHOTOS = 30;
const MAX_PAGE_BYTES = 4 * 1024 * 1024;
const FULL_SIZE_MIN = 1000;

export function isAllowedImageUrl(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.port && !u.username && /(^|\.)fbcdn\.net$/.test(u.hostname);
  } catch {
    return false;
  }
}

const isPostPhoto = (uri) => /\/t39\.30808-6\//.test(uri);
export const photoKeyOf = (uri) => uri.match(/\/(\d+_\d+_\d+_[a-z])\.\w+/)?.[1] ?? uri.split('?')[0];
const longSide = (p) => Math.max(p.width, p.height);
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

export function readPostInfo(html) {
  const counts = [...html.matchAll(/"\w*subattachments":\{"count":(\d+)/g)].map((m) => Number(m[1]));
  const token = html.match(/"mediaset_token":"([\w.-]+)"/)?.[1] ?? null;
  return { total: counts.length ? Math.max(...counts) : 0, setToken: token };
}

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

export function readPostText(html) {
  return readMeta(html, 'og:description')?.trim() || null;
}

function withBudget(get, budgetMs) {
  const until = Date.now() + budgetMs;
  return (url, opts = {}) => {
    const left = until - Date.now();
    if (left <= 0) return Promise.reject(new DownloadTimeoutError());
    return get(url, { ...opts, deadlineMs: Math.min(opts.deadlineMs ?? 30_000, left) });
  };
}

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

async function fetchFullSize(fbid, deps) {
  try {
    const html = await fetchPostPage(`https://www.facebook.com/photo.php?fbid=${fbid}`, deps);
    const photos = extractPhotoUrls(html);
    return photos.find((p) => p.fbid === fbid) ?? (photos.length === 1 ? photos[0] : null);
  } catch (err) {
    if (err instanceof DownloadTimeoutError) throw err;
    return null;
  }
}

const setUrl = (token) => `https://www.facebook.com/media/set/?set=${encodeURIComponent(token)}&type=3`;
function addSetPhotos(slots, setHtml) {
  const setPhotos = new Map(extractPhotoUrls(setHtml).filter((p) => p.fbid).map((p) => [p.fbid, p]));
  for (const fbid of extractSetPhotoIds(setHtml)) {
    if (!slots.some((s) => s.fbid === fbid)) slots.push({ fbid, photo: setPhotos.get(fbid) ?? null });
  }
  for (const [fbid, photo] of setPhotos) if (!slots.some((s) => s.fbid === fbid)) slots.push({ fbid, photo });
}

const CONCURRENCY = 4;

export { mapLimit };
async function finalizeSlots(slots, deps) {
  const photos = await mapLimit(slots.slice(0, MAX_PHOTOS), CONCURRENCY, async (slot) => {
    const photo = slot.photo;
    if ((!photo || longSide(photo) < FULL_SIZE_MIN) && slot.fbid) return (await fetchFullSize(slot.fbid, deps)) ?? photo;
    return photo;
  });
  return photos.filter(Boolean);
}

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
    }
  }

  return { photos: await finalizeSlots(slots, deps), total: Math.max(total, slots.length) };
}

function looksIncomplete({ photos, total }) {
  if (photos.length === 0 || photos.length < Math.min(total, MAX_PHOTOS)) return true;
  return photos.every((p) => !p.fbid);
}

export function downloadPhotos(photos, dir, { get = httpGet, ffmpegPath } = {}) {
  return downloadImages(photos, dir, { isAllowed: isAllowedImageUrl, get, ffmpegPath });
}

async function downloadPlan(plan, text, dir, deps) {
  if (plan.photos.length === 0) throw new NoMediaError();
  const items = await downloadPhotos(plan.photos, dir, deps);
  if (items.length === 0) throw new NoMediaError();
  if (plan.total > items.length) addNote(items, note('note.someOfPhotos', { n: items.length, total: plan.total }));
  if (text) items.text = text;
  return items;
}

export async function fetchFacebookPhotos(postUrl, dir, { budgetMs = 120_000, get = httpGet, typedOnly = false, ...rest } = {}) {
  const deps = { ...rest, get: withBudget(get, budgetMs) };
  let html;
  try {
    html = await fetchPostPage(postUrl, deps);
  } catch (err) {
    if (!(err instanceof PrivateContentError)) throw err;
    html = await fetchPostPage(postUrl, deps);
  }
  let plan = await planPhotos(html, deps, { typedOnly });

  if (!typedOnly && looksIncomplete(plan)) {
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

export async function fetchFacebookAlbum(albumUrl, dir, { budgetMs = 120_000, get = httpGet, ...rest } = {}) {
  const deps = { ...rest, get: withBudget(get, budgetMs) };
  const html = await fetchPostPage(albumUrl, deps);
  const slots = [];
  addSetPhotos(slots, html);
  const photos = await finalizeSlots(slots, deps);
  return downloadPlan({ photos, total: slots.length }, readMeta(html, 'og:title'), dir, deps);
}
