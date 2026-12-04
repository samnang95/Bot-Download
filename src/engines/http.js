import https from 'node:https';

// Ordinary browser request headers (the same kind yt-dlp sends). No cookies, no login.
export const BROWSER_HEADERS = Object.freeze({
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-us,en;q=0.5',
  'Sec-Fetch-Mode': 'navigate',
  'Accept-Encoding': 'identity',
});

export class HttpError extends Error {
  constructor(message, { status, tooLarge = false, timedOut = false, cause } = {}) {
    super(message, { cause });
    this.name = 'HttpError';
    Object.assign(this, { status, tooLarge, timedOut });
  }
}

/**
 * Single HTTPS GET without following redirects.
 * Resolves { status, location, contentType, body } where body is a Buffer
 * (empty when readBody is false). Aborts if the body exceeds maxBytes.
 * timeoutMs: max idle time on the socket. deadlineMs: max total time for the whole
 * request, so a server that sends 1 byte at a time can't hold us forever.
 */
export function httpGet(
  url,
  { timeoutMs = 15_000, deadlineMs = 30_000, maxBytes = 5 * 1024 * 1024, readBody = true, headers = BROWSER_HEADERS } = {},
) {
  return new Promise((_resolve, _reject) => {
    let deadline;
    let timedOut = false;
    const resolve = (v) => {
      clearTimeout(deadline);
      _resolve(v);
    };
    const reject = (e) => {
      clearTimeout(deadline);
      _reject(e);
    };
    let u;
    try {
      u = new URL(url);
    } catch (err) {
      return reject(new HttpError('invalid url', { cause: err }));
    }
    if (u.protocol !== 'https:') return reject(new HttpError('only https is allowed'));

    const req = https.get(u, { headers, timeout: timeoutMs }, (res) => {
      // Settles the promise if the stream ends abnormally (no-op after a normal 'end').
      res.on('close', () => reject(new HttpError(timedOut ? 'timeout' : 'connection closed', { status: res.statusCode, timedOut })));
      const meta = { status: res.statusCode, location: res.headers.location, contentType: res.headers['content-type'] ?? '' };
      if (!readBody) {
        res.resume();
        return resolve({ ...meta, body: Buffer.alloc(0) });
      }
      const declared = Number(res.headers['content-length'] || 0);
      if (declared > maxBytes) {
        res.destroy();
        return reject(new HttpError('response too large', { status: res.statusCode, tooLarge: true }));
      }
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxBytes) {
          res.destroy();
          reject(new HttpError('response too large', { status: res.statusCode, tooLarge: true }));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve({ ...meta, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    const stop = (msg) => {
      timedOut = true;
      req.destroy(new HttpError(msg, { timedOut: true }));
    };
    deadline = setTimeout(() => stop('deadline exceeded'), deadlineMs);
    req.on('timeout', () => stop('timeout'));
    req.on('error', (err) => reject(err instanceof HttpError ? err : new HttpError('request failed', { cause: err })));
  });
}
