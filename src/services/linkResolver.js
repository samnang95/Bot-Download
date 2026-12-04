import { httpGet } from '../engines/http.js';
import { detectPlatform } from './platformDetector.js';
import { DownloadError, NoMediaError, PrivateContentError, UnsupportedUrlError } from '../errors/index.js';

/** One request, no automatic redirects. Resolves { status, location }. */
export async function requestHead(url, { timeoutMs = 10_000 } = {}) {
  const { status, location } = await httpGet(url, { timeoutMs, readBody: false });
  return { status, location };
}

/**
 * Some short links (t.co) answer browsers with a small page that redirects with
 * <meta http-equiv="refresh" content="0;URL=...">. Returns that URL, or null.
 */
export async function readRefresh(url, { get = httpGet } = {}) {
  const res = await get(url, { timeoutMs: 10_000, maxBytes: 64 * 1024 });
  if (res.status !== 200) return null;
  const html = res.body.toString('utf8');
  const m = html.match(/<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["']?\d+\s*;\s*url=([^"'>\s]+)/i);
  return m ? m[1].replace(/&amp;/g, '&') : null;
}

/**
 * Check one redirect hop: the target must be a recognized URL on the same platform.
 * Returns the detection for the target, or throws a typed error.
 */
export function checkRedirect(location, currentUrl, platform) {
  const next = new URL(location, currentUrl);
  if (/^\/(login|checkpoint|accounts\/login)\b/.test(next.pathname)) throw new PrivateContentError();

  const d = detectPlatform(next.toString());
  if (!d.ok) {
    if (d.reason === 'login_required') throw new PrivateContentError();
    if (d.platform === platform) throw new NoMediaError();
  }
  if (d.platform !== platform) {
    throw new UnsupportedUrlError('That link redirects to a different site, so I can\'t use it.');
  }
  return d;
}

/**
 * Follow a short/share link hop by hop. Every hop must stay on the same platform
 * (checked with detectPlatform), so a redirect can never send us to another host.
 * Returns a detection for the canonical (non-short) URL.
 */
export async function resolveShortLink(detection, { maxHops = 5, request = requestHead, refresh = readRefresh } = {}) {
  let current = detection;
  for (let hop = 0; hop < maxHops; hop++) {
    if (!current.short) return current;

    let res;
    try {
      res = await request(current.url);
    } catch (err) {
      throw new DownloadError('short link request failed', { cause: err });
    }

    // A page instead of a redirect: it may redirect with a meta refresh (t.co does).
    if (res.status === 200 && !res.location) {
      res = { location: await refresh(current.url).catch(() => null) };
      if (res.location) {
        current = checkRedirect(res.location, current.url, detection.platform);
        continue;
      }
    }
    if (!res.location || res.status < 300 || res.status >= 400) {
      throw new NoMediaError("I couldn't open that share link. The post may have been deleted, or it isn't public.");
    }
    current = checkRedirect(res.location, current.url, detection.platform);
  }
  throw new DownloadError('too many redirects');
}
