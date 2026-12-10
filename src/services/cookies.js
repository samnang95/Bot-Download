import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DownloadError, NoMediaError, PrivateContentError } from '../errors/index.js';
import { BROWSER_HEADERS } from '../engines/http.js';

/** Platforms that may use a login (cookies file data/cookies/{id}.txt). */
export const LOGIN_PLATFORMS = Object.freeze(['facebook', 'x', 'reddit', 'youtube', 'instagram']);

/** The cookie that shows a session is logged in, per platform (used for the /cookies status). */
export const SESSION_COOKIES = Object.freeze({
  facebook: ['c_user', 'xs'],
  x: ['auth_token'],
  reddit: ['reddit_session', 'token_v2'],
  youtube: ['__Secure-3PSID', 'SID', 'LOGIN_INFO'],
  instagram: ['sessionid'],
});

const HEADER = '# Netscape HTTP Cookie File';

/**
 * Parse a cookies.txt file (Netscape format, as browser extensions and yt-dlp write it):
 * domain, include-subdomains, path, secure, expires, name, value, separated by tabs.
 */
export function parseCookies(text) {
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    let line = raw;
    if (line.startsWith('#HttpOnly_')) line = line.slice('#HttpOnly_'.length);
    else if (line.startsWith('#') || !line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 7) continue;
    const [domain, , cookiePath, secure, expires, name, ...rest] = parts;
    if (!domain || !name) continue;
    out.push({
      domain: domain.toLowerCase().replace(/^\./, ''),
      path: cookiePath || '/',
      secure: secure.toUpperCase() === 'TRUE',
      expires: Number(expires) || 0, // 0: session cookie
      name,
      value: rest.join('\t'),
    });
  }
  return out;
}

const live = (c, nowSec) => c.expires === 0 || c.expires > nowSec;

/** The Cookie header for a URL: only cookies of that host (or a parent domain), path and scheme. */
export function cookieHeader(cookies, rawUrl, nowSec = Date.now() / 1000) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return '';
  }
  const host = u.hostname.toLowerCase();
  return cookies
    .filter((c) => live(c, nowSec))
    .filter((c) => host === c.domain || host.endsWith(`.${c.domain}`))
    .filter((c) => u.pathname.startsWith(c.path))
    .filter((c) => !c.secure || u.protocol === 'https:')
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

/**
 * Errors after which a retry with the login may work: login-only, "not found" for logged-out
 * visitors, YouTube's bot check, and rate limits for logged-out visitors.
 */
export function needsLogin(err) {
  if (err instanceof PrivateContentError) return true;
  if (err instanceof NoMediaError) return RETRY_KEYS.has(err.key);
  if (err instanceof DownloadError) return err.meta?.upstream === 'bot-check' || err.meta?.upstream === 429;
  return false;
}
const RETRY_KEYS = new Set(['error.notFound', 'error.noMedia', 'error.facebookNoMedia', 'error.x.unavailable']);

/**
 * The login cookies, one file per platform in `dir` (never committed: data/ is git-ignored).
 * Files are read when needed, so new or updated cookies work without a restart.
 */
export function createCookieStore({ dir, loginUserIds = [], logger }) {
  const allowed = new Set(loginUserIds);
  const warned = new Set();

  async function load(platform) {
    if (!LOGIN_PLATFORMS.includes(platform)) return null;
    const file = path.join(dir, `${platform}.txt`);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) return null;
    // Cookies are passwords: other users of the computer must not be able to read them.
    if (info.mode & 0o077 && !warned.has(file)) {
      warned.add(file);
      logger?.warn({ platform }, 'cookies file is readable by other users: run chmod 600 on it');
    }
    const cookies = parseCookies(await readFile(file, 'utf8'));
    return cookies.length > 0 ? cookies : null;
  }

  return {
    /** May this user's downloads use the login? */
    canUse: (userId) => allowed.has(userId),

    /**
     * The login for one platform, or null if there is no cookies file for it.
     * writeTo(file): a private copy for yt-dlp (it rewrites the file it is given).
     */
    async forPlatform(platform) {
      const cookies = await load(platform);
      if (!cookies) return null;
      return {
        platform,
        header: (url) => cookieHeader(cookies, url),
        async writeTo(file) {
          const lines = cookies.map((c) =>
            [c.domain.includes('.') ? `.${c.domain}` : c.domain, 'TRUE', c.path, c.secure ? 'TRUE' : 'FALSE', c.expires, c.name, c.value].join('\t'),
          );
          await writeFile(file, `${HEADER}\n${lines.join('\n')}\n`, { mode: 0o600 });
          return file;
        },
      };
    },

    /** Per platform: is there a cookies file, is the session cookie in it, and until when. */
    async status(nowSec = Date.now() / 1000) {
      const out = [];
      for (const platform of LOGIN_PLATFORMS) {
        const cookies = await load(platform);
        const session = (cookies ?? []).filter((c) => SESSION_COOKIES[platform].includes(c.name));
        const valid = session.filter((c) => live(c, nowSec));
        const expires = valid.map((c) => c.expires).filter((n) => n > 0);
        out.push({
          platform,
          present: Boolean(cookies),
          loggedIn: valid.length > 0,
          expired: session.length > 0 && valid.length === 0,
          expiresAt: expires.length ? new Date(Math.min(...expires) * 1000) : null,
        });
      }
      return out;
    },
  };
}

/** A GET function that adds the login's Cookie header (only for URLs the cookies belong to). */
export function withLogin(get, login) {
  if (!login) return get;
  return (url, opts = {}) => {
    const cookie = login.header(url);
    if (!cookie) return get(url, opts);
    const base = opts.headers ?? BROWSER_HEADERS; // keep the default browser headers
    return get(url, { ...opts, headers: { ...base, Cookie: cookie } });
  };
}
