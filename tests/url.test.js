import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractUrls, hostMatches, normalizeUrl } from '../src/utils/url.js';

test('extracts url and text_link entities, de-duplicated', () => {
  const text = 'look https://a.com/x and https://a.com/x';
  const entities = [
    { type: 'url', offset: 5, length: 15 },
    { type: 'url', offset: 25, length: 15 },
    { type: 'text_link', offset: 0, length: 4, url: 'https://b.com/y' },
  ];
  assert.deepEqual(extractUrls(text, entities), ['https://a.com/x', 'https://b.com/y']);
});

test('entity offsets work with emoji before the link (UTF-16)', () => {
  const text = '🔥🔥 https://a.com/x';
  assert.deepEqual(extractUrls(text, [{ type: 'url', offset: 5, length: 15 }]), ['https://a.com/x']);
});

test('regex fallback strips trailing punctuation', () => {
  assert.deepEqual(extractUrls('see (https://a.com/x).'), ['https://a.com/x']);
});

test('no urls -> empty array', () => {
  assert.deepEqual(extractUrls('hello'), []);
  assert.deepEqual(extractUrls(undefined, undefined), []);
});

test('normalize: upgrades http, lowercases host, strips tracking + fragment', () => {
  const u = normalizeUrl('http://WWW.Instagram.com./p/abc/?igsh=xyz&utm_source=ig&keep=1#frag');
  assert.equal(u.toString(), 'https://www.instagram.com/p/abc/?keep=1');
});

test('normalize: adds scheme when missing', () => {
  assert.equal(normalizeUrl('instagram.com/p/abc').toString(), 'https://instagram.com/p/abc');
});

test('normalize: rejects unsafe or non-web urls', () => {
  for (const bad of [
    'javascript:alert(1)',
    'file:///etc/passwd',
    'ftp://instagram.com/p/x',
    'https://user:pass@instagram.com/p/x',
    'https://instagram.com:8080/p/x',
    'http://127.0.0.1/p/x',
    'http://2130706433/',
    'http://0x7f.0.0.1/',
    'http://[::1]/',
    'https://' + 'a'.repeat(3000) + '.com',
    '',
    'not a url at all',
  ]) {
    assert.equal(normalizeUrl(bad), null, bad);
  }
});

test('hostMatches requires exact domain or real subdomain', () => {
  assert.ok(hostMatches('instagram.com', 'instagram.com'));
  assert.ok(hostMatches('www.instagram.com', 'instagram.com'));
  assert.ok(!hostMatches('evil-instagram.com', 'instagram.com'));
  assert.ok(!hostMatches('instagram.com.evil.com', 'instagram.com'));
});
