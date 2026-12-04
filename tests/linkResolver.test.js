import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveShortLink } from '../src/services/linkResolver.js';
import { detectPlatform } from '../src/services/platformDetector.js';
import { NoMediaError, PrivateContentError, UnsupportedUrlError } from '../src/errors/index.js';

const share = detectPlatform('https://www.facebook.com/share/v/1AbCdEf/');
const fakeRequest = (map) => async (url) => map[url] ?? { status: 200 };

test('non-short links are returned unchanged without any request', async () => {
  const d = detectPlatform('https://www.facebook.com/reel/123');
  assert.equal(await resolveShortLink(d, { request: () => assert.fail('no request expected') }), d);
});

test('follows redirect to canonical facebook url', async () => {
  const r = await resolveShortLink(share, {
    request: fakeRequest({ [share.url]: { status: 302, location: 'https://www.facebook.com/reel/999?rdid=x' } }),
  });
  assert.equal(r.kind, 'reel');
  assert.equal(r.id, '999');
  assert.equal(r.short, false);
});

test('relative redirects and multiple hops work', async () => {
  const fbw = detectPlatform('https://fb.watch/abc/');
  const r = await resolveShortLink(fbw, {
    request: fakeRequest({
      'https://fb.watch/abc/': { status: 301, location: 'https://www.facebook.com/share/v/1AbCdEf/' },
      [share.url]: { status: 302, location: '/watch/?v=555' },
    }),
  });
  assert.equal(r.id, '555');
});

test('redirect to another host is refused', async () => {
  await assert.rejects(
    resolveShortLink(share, { request: fakeRequest({ [share.url]: { status: 302, location: 'http://169.254.169.254/latest' } }) }),
    UnsupportedUrlError,
  );
  await assert.rejects(
    resolveShortLink(share, { request: fakeRequest({ [share.url]: { status: 302, location: 'https://evil.example/x' } }) }),
    UnsupportedUrlError,
  );
});

test('login redirect -> private; no redirect -> not found', async () => {
  await assert.rejects(
    resolveShortLink(share, { request: fakeRequest({ [share.url]: { status: 302, location: '/login/?next=x' } }) }),
    PrivateContentError,
  );
  await assert.rejects(resolveShortLink(share, { request: fakeRequest({}), refresh: async () => null }), NoMediaError);
});

test('redirect loop stops', async () => {
  await assert.rejects(
    resolveShortLink(share, { request: fakeRequest({ [share.url]: { status: 302, location: share.url } }) }),
    /too many redirects/,
  );
});
