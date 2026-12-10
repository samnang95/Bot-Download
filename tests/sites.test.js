import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectPlatform } from '../src/services/platformDetector.js';
import { YTDLP_SITES, createYtDlpSiteProvider, vimeoPlayerUrl } from '../src/providers/sites.js';
import { imgurAlbumMedia, imgurMeta, imgurPostData, imgurSingleMedia, isAllowedImgurMedia } from '../src/providers/imgur.js';
import { classifyError } from '../src/engines/ytdlp.js';
import { NoMediaError } from '../src/errors/index.js';
import { createProviderRegistry } from '../src/providers/index.js';

const site = (id) => YTDLP_SITES.find((s) => s.id === id);

test('detects the new video, audio and image sites', () => {
  const cases = [
    ['https://vimeo.com/22439234', 'vimeo', 'video', '22439234'],
    ['https://vimeo.com/22439234/abcdef1234', 'vimeo', 'video', '22439234'],
    ['https://player.vimeo.com/video/76979871?h=abc123def', 'vimeo', 'video', '76979871'],
    ['https://vimeo.com/channels/staffpicks/22439234', 'vimeo', 'video', '22439234'],
    ['https://www.dailymotion.com/video/x5kesuj', 'dailymotion', 'video', 'x5kesuj'],
    ['https://dai.ly/x5kesuj', 'dailymotion', 'video', 'x5kesuj'],
    ['https://clips.twitch.tv/FaintLightGullWholeWheat', 'twitch', 'clip', 'FaintLightGullWholeWheat'],
    ['https://www.twitch.tv/someone/clip/FaintLightGullWholeWheat-abc', 'twitch', 'clip', 'FaintLightGullWholeWheat-abc'],
    ['https://m.twitch.tv/videos/1234567890', 'twitch', 'vod', '1234567890'],
    ['https://kick.com/streamer/clips/clip_01HABCDEFGHJKMNPQRST', 'kick', 'clip', 'clip_01HABCDEFGHJKMNPQRST'],
    ['https://kick.com/streamer?clip=clip_01HABCDEFGHJKMNPQRST', 'kick', 'clip', 'clip_01HABCDEFGHJKMNPQRST'],
    ['https://kick.com/streamer/videos/0b4f0f1e-1a2b-4c3d-8e9f-0123456789ab', 'kick', 'vod', '0b4f0f1e-1a2b-4c3d-8e9f-0123456789ab'],
    ['https://rumble.com/vdmum1-moose-the-dog-helps-girls-dig-a-snow-fort.html', 'rumble', 'video', 'vdmum1-moose-the-dog-helps-girls-dig-a-snow-fort.html'],
    ['https://rumble.com/embed/v5pv5f8/', 'rumble', 'embed', 'v5pv5f8'],
    ['https://streamable.com/dnd1', 'streamable', 'video', 'dnd1'],
    ['https://vk.com/video205387401_165548505', 'vk', 'video', '205387401_165548505'],
    ['https://vkvideo.ru/video-12345_67890', 'vk', 'video', '-12345_67890'],
    ['https://9gag.com/gag/ae5Ag7B', '9gag', 'post', 'ae5Ag7B'],
    ['https://soundcloud.com/the80m/the-following', 'soundcloud', 'track', 'the80m/the-following'],
    ['https://m.soundcloud.com/the80m/the-following/s-AbCdE12345', 'soundcloud', 'track', 'the80m/the-following/s-AbCdE12345'],
    ['https://www.mixcloud.com/dholbach/cryptkeeper/', 'mixcloud', 'mix', 'dholbach/cryptkeeper'],
    ['https://imgur.com/A61SaA1', 'imgur', 'image', 'A61SaA1'],
    ['https://i.imgur.com/A61SaA1.gifv', 'imgur', 'image', 'A61SaA1'],
    ['https://i.imgur.com/soPAph1h.jpg', 'imgur', 'image', 'soPAph1'],
    ['https://imgur.com/a/j6Orj', 'imgur', 'album', 'j6Orj'],
    ['https://imgur.com/a/literary-analysis-j6Orj', 'imgur', 'album', 'j6Orj'],
    ['https://imgur.com/gallery/funny-cat-j6Orj', 'imgur', 'gallery', 'j6Orj'],
  ];
  for (const [u, platform, kind, id] of cases) {
    const d = detectPlatform(u);
    assert.equal(d.ok, true, u);
    assert.deepEqual([d.platform, d.kind, d.id], [platform, kind, id], u);
  }
});

test('short links, live channels and lists are handled', () => {
  assert.equal(detectPlatform('https://on.soundcloud.com/AbCd1234').short, true);
  assert.equal(detectPlatform('https://www.twitch.tv/somechannel').reason, 'live');
  assert.equal(detectPlatform('https://kick.com/somechannel').reason, 'live');
  assert.equal(detectPlatform('https://soundcloud.com/the80m/sets/an-album').reason, 'unsupported_content');
  assert.equal(detectPlatform('https://soundcloud.com/discover/sets/new').reason, 'unsupported_content');
  assert.equal(detectPlatform('https://www.mixcloud.com/dholbach/uploads/').reason, 'unsupported_content');
  assert.equal(detectPlatform('https://vimeo.com/user12345').reason, 'unsupported_content');
});

test('yt-dlp gets an address rebuilt from the id', () => {
  const d = (u) => detectPlatform(u);
  assert.equal(vimeoPlayerUrl(d('https://vimeo.com/22439234')), 'https://player.vimeo.com/video/22439234');
  assert.equal(vimeoPlayerUrl(d('https://vimeo.com/22439234/abcdef1234')), 'https://player.vimeo.com/video/22439234?h=abcdef1234');
  assert.equal(vimeoPlayerUrl(d('https://player.vimeo.com/video/76979871?h=abc123')), 'https://player.vimeo.com/video/76979871?h=abc123');
  assert.equal(site('twitch').url(d('https://www.twitch.tv/x/clip/Abc-def')), 'https://clips.twitch.tv/Abc-def');
  assert.equal(site('twitch').url(d('https://www.twitch.tv/videos/1234567890')), 'https://www.twitch.tv/videos/1234567890');
  assert.equal(
    site('kick').url(d('https://kick.com/streamer?clip=clip_01HABCDEFGHJKMNPQRST')),
    'https://kick.com/streamer/clips/clip_01HABCDEFGHJKMNPQRST',
  );
  assert.equal(site('rumble').url(d('https://rumble.com/embed/v5pv5f8/')), 'https://rumble.com/embed/v5pv5f8/');
  assert.equal(site('dailymotion').url(d('https://dai.ly/x5kesuj')), 'https://www.dailymotion.com/video/x5kesuj');
  assert.equal(site('soundcloud').url(d('https://soundcloud.com/a/b')), 'https://soundcloud.com/a/b');
});

test('every new site is in the registry', () => {
  const reg = createProviderRegistry({ config: {} });
  for (const id of ['vimeo', 'dailymotion', 'twitch', 'kick', 'rumble', 'streamable', 'vk', '9gag', 'soundcloud', 'mixcloud', 'imgur']) {
    assert.equal(reg.get({ platform: id }).id, id);
  }
});

const config = { maxFileSizeBytes: 50 * 1024 * 1024 };
const noResolve = async (d) => d;

test('video site: title as caption, reduced note when a smaller version was sent', async () => {
  let seen;
  const p = createYtDlpSiteProvider(site('streamable'), {
    config,
    resolveShortLink: noResolve,
    download: async (url, dir, opts) => {
      seen = { url, opts };
      return { items: [{ type: 'video', path: 'x.mp4', size: 1 }], title: 'Hello', reduced: true, height: 480 };
    },
  });
  const items = await p.fetch(detectPlatform('https://streamable.com/dnd1'), '/tmp/x', { maxHeight: 720 });
  assert.equal(seen.url, 'https://streamable.com/dnd1');
  assert.deepEqual(seen.opts.extractors, ['Streamable']);
  assert.equal(seen.opts.maxHeight, 720);
  assert.equal(items.text, 'Hello');
  assert.ok(items.note);
});

test('audio site: sent as MP3, note only when the bitrate was lowered', async () => {
  const make = (kbps) =>
    createYtDlpSiteProvider(site('mixcloud'), {
      config,
      resolveShortLink: noResolve,
      getAudio: async () => ({ items: [{ type: 'audio', path: 'a.mp3', size: 1 }], kbps }),
      download: async () => assert.fail('no video download for audio sites'),
    });
  const d = detectPlatform('https://www.mixcloud.com/dholbach/cryptkeeper/');
  assert.equal((await make(192).fetch(d, '/tmp/x')).note, undefined);
  assert.ok((await make(96).fetch(d, '/tmp/x')).note);
});

test('9GAG photo post: falls back to the image when there is no video', async () => {
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const asked = [];
  const p = createYtDlpSiteProvider(site('9gag'), {
    config,
    resolveShortLink: noResolve,
    download: async () => {
      throw new NoMediaError();
    },
    get: async (url) => {
      asked.push(url);
      return url.includes('_700b') ? { status: 404, body: Buffer.alloc(0) } : { status: 200, contentType: 'image/jpeg', body: jpg };
    },
  });
  const os = await import('node:os');
  const { mkdtemp, rm } = await import('node:fs/promises');
  const dir = await mkdtemp(`${os.tmpdir()}/t9-`);
  try {
    const items = await p.fetch(detectPlatform('https://9gag.com/gag/aBcDeF1'), dir);
    assert.equal(items.length, 1);
    assert.equal(items[0].type, 'photo');
    assert.deepEqual(asked, [
      'https://img-9gag-fun.9cache.com/photo/aBcDeF1_700b.jpg',
      'https://img-9gag-fun.9cache.com/photo/aBcDeF1_460s.jpg',
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('DRM-protected video gets its own message', () => {
  const err = classifyError('ERROR: This format is DRM protected; Try selecting another format');
  assert.ok(err instanceof NoMediaError);
  assert.equal(err.key, 'error.drm');
});

test('Imgur album data: photos as they are, animated items as MP4', () => {
  const inner = JSON.stringify({
    title: "It's a title",
    media: [
      { id: 'aaaaaaa', type: 'image', url: 'https://i.imgur.com/aaaaaaa.jpeg', metadata: { is_animated: false } },
      { id: 'bbbbbbb', type: 'image', url: 'https://i.imgur.com/bbbbbbb.gif', metadata: { is_animated: true, has_sound: false } },
      { id: 'ccccccc', type: 'video', url: 'https://i.imgur.com/ccccccc.mp4', metadata: { is_animated: true, has_sound: true } },
      { id: 'ddddddd', type: 'image', url: 'https://evil.example/x.jpg', metadata: {} },
    ],
  });
  // The page has it as a JS string, which may use \' (not valid JSON).
  const html = `<script>window.postDataJSON=${JSON.stringify(inner).replace("It's", "It\\'s")}</script>`;
  const { entries, total, title } = imgurAlbumMedia(imgurPostData(html));
  assert.equal(title, "It's a title");
  assert.equal(total, 3);
  assert.deepEqual(entries, [
    { type: 'photo', url: 'https://i.imgur.com/aaaaaaa.jpeg' },
    { type: 'video', url: 'https://i.imgur.com/bbbbbbb.mp4', animation: true },
    { type: 'video', url: 'https://i.imgur.com/ccccccc.mp4' },
  ]);
});

test('Imgur single page: video stream first, else the original image', () => {
  const gif =
    '<meta property="og:title" data-react-helmet="true" content="MRW &amp; more">' +
    '<meta property="og:image" data-react-helmet="true" content="https://i.imgur.com/A61SaA1.jpg?fbplay">' +
    '<meta name="twitter:player:stream" data-react-helmet="true" content="https://i.imgur.com/A61SaA1.mp4">';
  assert.deepEqual(imgurSingleMedia(gif), { entries: [{ type: 'video', url: 'https://i.imgur.com/A61SaA1.mp4', animation: true }], title: 'MRW & more' });
  const photo =
    '<meta property="og:title" data-react-helmet="true" content="Imgur: The magic of the Internet">' +
    '<meta property="og:image" data-react-helmet="true" content="https://i.imgur.com/soPAph1.jpeg?fb">';
  assert.deepEqual(imgurSingleMedia(photo), { entries: [{ type: 'photo', url: 'https://i.imgur.com/soPAph1.jpeg' }], title: null });
  assert.equal(imgurMeta('<meta property="og:video" content="x">', 'og:image'), null);
  assert.equal(isAllowedImgurMedia('https://i.imgur.com.evil.example/a.jpg'), false);
  assert.equal(isAllowedImgurMedia('http://i.imgur.com/a.jpg'), false);
});
