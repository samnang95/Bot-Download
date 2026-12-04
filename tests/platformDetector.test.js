import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectPlatform } from '../src/services/platformDetector.js';

const ok = [
  // [url, platform, kind, id, short]
  ['https://www.instagram.com/p/C1a2B3c4D5e/', 'instagram', 'post', 'C1a2B3c4D5e', false],
  ['https://www.instagram.com/reel/C1a2B3c4D5e/?igsh=abc', 'instagram', 'reel', 'C1a2B3c4D5e', false],
  ['https://instagram.com/reels/C1a2B3c4D5e', 'instagram', 'reel', 'C1a2B3c4D5e', false],
  ['https://www.instagram.com/someuser/p/C1a2B3c4D5e/', 'instagram', 'post', 'C1a2B3c4D5e', false],
  ['https://www.instagram.com/tv/C1a2B3c4D5e/', 'instagram', 'video', 'C1a2B3c4D5e', false],
  ['https://www.instagram.com/share/reel/BAabc123', 'instagram', 'share', 'BAabc123', true],
  ['https://instagr.am/p/C1a2B3c4D5e/', 'instagram', 'post', 'C1a2B3c4D5e', false],

  ['https://www.facebook.com/share/p/1GevfuKFGe/', 'facebook', 'share', '1GevfuKFGe', true],
  ['https://www.facebook.com/share/v/1AbCdEf/', 'facebook', 'share', '1AbCdEf', true],
  ['https://www.facebook.com/share/r/1AbCdEf/', 'facebook', 'share', '1AbCdEf', true],
  ['https://www.facebook.com/share/1AbCdEf/?mibextid=xyz', 'facebook', 'share', '1AbCdEf', true],
  ['https://fb.watch/abcDEF123/', 'facebook', 'video', 'abcDEF123', true],
  ['https://www.facebook.com/reel/1234567890', 'facebook', 'reel', '1234567890', false],
  ['https://www.facebook.com/watch/?v=1234567890', 'facebook', 'video', '1234567890', false],
  ['https://www.facebook.com/somepage/videos/1234567890/', 'facebook', 'video', '1234567890', false],
  ['https://www.facebook.com/somepage/videos/my-title/1234567890/', 'facebook', 'video', '1234567890', false],
  ['https://m.facebook.com/somepage/posts/pfbid02abcXYZ', 'facebook', 'post', 'pfbid02abcXYZ', false],
  ['https://www.facebook.com/some.user.123/posts/1140021242203877:1461834329433639', 'facebook', 'post', '1140021242203877:1461834329433639', false],
  ['https://web.facebook.com/groups/123/posts/456/', 'facebook', 'post', '456', false],
  ['https://www.facebook.com/photo/?fbid=987654321&set=a.1', 'facebook', 'photo', '987654321', false],
  ['https://www.facebook.com/photo.php?fbid=987654321', 'facebook', 'photo', '987654321', false],
  ['https://www.facebook.com/NASA/photos/a.10150325087426772/10161927383771772/?type=3', 'facebook', 'photo', '10161927383771772', false],
  ['https://www.facebook.com/NASA/photos/pcb.10161927383771772/10161927383771772/', 'facebook', 'photo', '10161927383771772', false],
  ['https://www.facebook.com/watch/live/?v=1234567890', 'facebook', 'video', '1234567890', false],
  ['https://www.facebook.com/media/set/?set=a.10150325087426772&type=3', 'facebook', 'album', 'a.10150325087426772', false],
  ['https://www.facebook.com/permalink.php?story_fbid=111&id=222', 'facebook', 'post', '111', false],

  ['https://www.tiktok.com/@some.user/video/7234567890123456789', 'tiktok', 'video', '7234567890123456789', false],
  ['https://www.tiktok.com/@some.user/photo/7234567890123456789', 'tiktok', 'photo', '7234567890123456789', false],
  ['https://vm.tiktok.com/ZMabc123/', 'tiktok', 'share', 'ZMabc123', true],
  ['https://vt.tiktok.com/ZSabc123/', 'tiktok', 'share', 'ZSabc123', true],
  ['https://www.tiktok.com/t/ZTabc123/', 'tiktok', 'share', 'ZTabc123', true],
  ['https://m.tiktok.com/@u/video/7234567890123456789?_r=1&_t=abc', 'tiktok', 'video', '7234567890123456789', false],
  ['https://www.tiktok.com/@/video/7234567890123456789', 'tiktok', 'video', '7234567890123456789', false],
  ['https://www.tiktok.com/share/video/7234567890123456789/', 'tiktok', 'video', '7234567890123456789', false],
  ['https://m.tiktok.com/v/7234567890123456789.html', 'tiktok', 'video', '7234567890123456789', false],

  ['https://www.linkedin.com/posts/jane-doe_topic-activity-7123456789012345678-AbCd', 'linkedin', 'post', '7123456789012345678', false],
  ['https://www.linkedin.com/posts/nguyen-van-a_t%C3%B4i-r%E1%BA%A5t-vui-activity-7123456789012345678-AbCd?utm_source=share', 'linkedin', 'post', '7123456789012345678', false],
  ['https://www.linkedin.com/posts/%E7%8E%8B%E5%B0%8F%E6%98%8E_%E6%97%A5%E6%9C%AC-activity-7123456789012345678-AbCd', 'linkedin', 'post', '7123456789012345678', false],
  ['https://www.linkedin.com/posts/jane-doe_topic-ugcPost-7123456789012345678-AbCd', 'linkedin', 'post', '7123456789012345678', false],
  ['https://www.linkedin.com/feed/update/urn%3Ali%3Aactivity%3A7123456789012345678/', 'linkedin', 'post', 'urn:li:activity:7123456789012345678', false],
  ['https://www.linkedin.com/feed/update/urn:li:activity:7123456789012345678/', 'linkedin', 'post', 'urn:li:activity:7123456789012345678', false],
  ['https://www.linkedin.com/embed/feed/update/urn:li:ugcPost:7123456789012345678', 'linkedin', 'post', 'urn:li:ugcPost:7123456789012345678', false],
  ['https://lnkd.in/gAbC123', 'linkedin', 'share', 'gAbC123', true],
];

for (const [url, platform, kind, id, short] of ok) {
  test(`detects ${url}`, () => {
    const r = detectPlatform(url);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual({ platform: r.platform, kind: r.kind, id: r.id, short: r.short }, { platform, kind, id, short });
    assert.ok(r.url.startsWith('https://'));
  });
}

const failing = [
  ['https://www.youtube.com/watch?v=abc', 'unsupported_platform'],
  ['https://evil-instagram.com/p/abc/', 'unsupported_platform'],
  ['https://instagram.com.evil.com/p/abc/', 'unsupported_platform'],
  ['https://www.instagram.com/someuser/', 'unsupported_content'],
  ['https://www.instagram.com/', 'unsupported_content'],
  ['https://www.instagram.com/stories/someuser/123/', 'login_required'],
  ['https://www.facebook.com/stories/123/', 'login_required'],
  ['https://www.facebook.com/watch/', 'unsupported_content'],
  ['https://www.facebook.com/somepage', 'unsupported_content'],
  ['https://www.tiktok.com/@some.user', 'unsupported_content'],
  ['https://www.tiktok.com/@some.user/live', 'live'],
  ['https://www.linkedin.com/in/jane-doe/', 'unsupported_content'],
  ['https://www.linkedin.com/posts/jane-doe_no-id-here', 'unsupported_content'],
  ['javascript:alert(1)', 'invalid_url'],
  ['http://127.0.0.1/p/abc', 'invalid_url'],
];

for (const [url, reason] of failing) {
  test(`rejects ${url} as ${reason}`, () => {
    const r = detectPlatform(url);
    assert.equal(r.ok, false);
    assert.equal(r.reason, reason);
  });
}

test('normalized url drops tracking params', () => {
  const r = detectPlatform('https://www.facebook.com/share/p/1GevfuKFGe/?mibextid=abc&fbclid=x');
  assert.equal(r.url, 'https://www.facebook.com/share/p/1GevfuKFGe/');
});
