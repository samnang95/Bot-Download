/**
 * URL helpers: extract links from Telegram messages and normalize them safely.
 * No network access happens here.
 */

export const MAX_URL_LENGTH = 2048;

// Query params that only track the sharer; removing them improves privacy and caching.
const TRACKING_PARAMS = [
  /^utm_/i,
  /^igsh(id)?$/i,
  /^fbclid$/i,
  /^mibextid$/i,
  /^rdid$/i,
  /^share_url$/i,
  /^_r$/i,
  /^_t$/i,
  /^is_from_webapp$/i,
  /^sender_device$/i,
  /^sender_web_id$/i,
  /^rcm$/i,
  /^tracking_?id$/i,
  /^trk$/i,
  /^lipi$/i,
];

// Fallback for plain text when Telegram did not provide entities.
const URL_REGEX = /\bhttps?:\/\/[^\s<>"'`]+/gi;
// Trailing punctuation that is usually sentence punctuation, not part of the link.
const TRAILING_PUNCT = /[.,!?;:)\]}>'"»”’]+$/u;

/**
 * Extract URLs from a Telegram message (text + entities), de-duplicated, in order.
 * Prefers Telegram's own entity parsing; falls back to a regex.
 */
export function extractUrls(text = '', entities = []) {
  const found = [];

  for (const e of entities ?? []) {
    if (e.type === 'url') {
      // Entity offsets are UTF-16 code units, same as JS string indexes.
      found.push(text.slice(e.offset, e.offset + e.length));
    } else if (e.type === 'text_link' && e.url) {
      found.push(e.url);
    }
  }

  if (found.length === 0) {
    for (const m of text.matchAll(URL_REGEX)) found.push(m[0].replace(TRAILING_PUNCT, ''));
  }

  return [...new Set(found.map((u) => u.trim()).filter(Boolean))];
}

/**
 * Parse and normalize a URL. Returns a URL object, or null if it is not a safe public web URL.
 * - only http/https (http is upgraded to https)
 * - no credentials, no custom ports, no IP-address hosts
 * - host lowercased, trailing dot removed
 * - tracking params and fragment removed
 */
export function normalizeUrl(input) {
  if (typeof input !== 'string' || input.length === 0 || input.length > MAX_URL_LENGTH) return null;

  let raw = input.trim();
  // Telegram marks "instagram.com/p/x" as a URL without a scheme.
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) raw = `https://${raw}`;

  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  if (url.port) return null;

  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || isIpAddress(host)) return null;

  url.protocol = 'https:';
  url.hostname = host;
  url.hash = '';

  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAMS.some((re) => re.test(key))) url.searchParams.delete(key);
  }

  return url;
}

/** True if host equals domain or is a subdomain of it (so "evil-instagram.com" does not match). */
export function hostMatches(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
}

function isIpAddress(host) {
  // URL() normalizes IPv4 (including decimal/hex forms) to dotted quads, and IPv6 to [..].
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[');
}
