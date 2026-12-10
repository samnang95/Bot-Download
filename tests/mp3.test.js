import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audioFileName, mp3Bitrate } from '../src/providers/common/media.js';
import { buildAudioArgs, parseArtist } from '../src/engines/ytdlp.js';
import { createYouTubeProvider, canonicalYouTubeUrl } from '../src/providers/youtube.js';
import { createMp3Callback, createMp3Command, MP3_CALLBACK } from '../src/bot/handlers/mp3.js';
import { mp3Button } from '../src/services/mediaService.js';
import { detectPlatform } from '../src/services/platformDetector.js';
import { sendMedia } from '../src/services/sender.js';
import { BusyError, NoMediaError } from '../src/errors/index.js';

const MB50 = 50 * 1024 * 1024;

test('MP3 bitrate: 192 kbps for songs, lower for long videos, none when even 32 kbps is too big', () => {
  assert.equal(mp3Bitrate(4 * 60, MB50), 192);
  assert.equal(mp3Bitrate(30 * 60, MB50), 192);
  assert.equal(mp3Bitrate(48 * 60, MB50), 128);
  assert.equal(mp3Bitrate(2 * 3600, MB50), 48);
  assert.equal(mp3Bitrate(5 * 3600, MB50), null);
  assert.equal(mp3Bitrate(null, MB50), 128);
  // the chosen bitrate really fits
  for (const min of [10, 45, 90, 150, 200]) {
    const kbps = mp3Bitrate(min * 60, MB50);
    assert.ok((kbps * 1000 * min * 60) / 8 < MB50, `${min} min`);
  }
});

test('MP3 file name comes from the title without path or control characters', () => {
  assert.equal(audioFileName('My Song / Live: "2024"'), 'My Song Live 2024.mp3');
  assert.equal(audioFileName('../../etc/passwd'), '.. .. etc passwd.mp3');
  assert.equal(audioFileName('a\u0000b\nc'), 'a b c.mp3');
  assert.equal(audioFileName(''), 'audio.mp3');
  assert.equal(audioFileName(null), 'audio.mp3');
  assert.equal(audioFileName('ក'.repeat(100)), `${'ក'.repeat(60)}.mp3`);
});

test('audio yt-dlp args: audio only, one item, thumbnail, URL after --', () => {
  const args = buildAudioArgs('https://www.youtube.com/watch?v=dQw4w9WgXcQ', { outDir: '/tmp/x', extractors: ['youtube'], maxSourceBytes: 400 });
  const after = (flag) => args[args.indexOf(flag) + 1];
  assert.equal(after('-f'), 'ba[protocol^=http]/ba');
  assert.equal(after('--use-extractors'), 'youtube');
  assert.equal(after('--max-filesize'), '400');
  assert.ok(args.includes('--no-playlist'));
  assert.ok(args.includes('--write-thumbnail'));
  assert.ok(args.includes('--ignore-config'));
  assert.equal(args.at(-2), '--');
  assert.equal(args.at(-1), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(parseArtist('x\nTBOT_ARTIST:"Rick Astley"\n'), 'Rick Astley');
  assert.equal(parseArtist('TBOT_ARTIST:NA'), null);
});

test('YouTube fetchAudio: canonical URL, note only when the bitrate was lowered', async () => {
  const calls = [];
  const make = (kbps) =>
    createYouTubeProvider({
      config: { maxFileSizeBytes: MB50 },
      getAudio: async (url, _dir, opts) => {
        calls.push({ url, opts });
        return { items: [{ type: 'audio', path: '/t/out.mp3', size: 1 }], kbps };
      },
    });
  const d = detectPlatform('https://youtu.be/dQw4w9WgXcQ');
  const song = await make(192).fetchAudio(d, '/tmp');
  assert.equal(calls[0].url, canonicalYouTubeUrl('dQw4w9WgXcQ'));
  assert.deepEqual(calls[0].opts.extractors, ['youtube']);
  assert.equal(song.note, undefined);
  const long = await make(64).fetchAudio(d, '/tmp');
  assert.match(long.note, /64 kbps/);

  const empty = createYouTubeProvider({ config: {}, getAudio: async () => ({ items: [] }) });
  await assert.rejects(empty.fetchAudio(d, '/tmp'), NoMediaError);
});

test('sender: audio goes out as music with title, artist, length, cover and file name', async () => {
  const calls = [];
  const ctx = { replyWithAudio: async (file, o) => calls.push({ file, o }) };
  const kb = { inline_keyboard: [] };
  await sendMedia(
    ctx,
    [{ type: 'audio', path: '/t/out.mp3', filename: 'Song.mp3', title: 'Song', performer: 'Band', duration: 200, thumbnail: '/t/c.jpg' }],
    { caption: 'cap', replyMarkup: kb },
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].file.filename, 'Song.mp3');
  assert.equal(calls[0].o.title, 'Song');
  assert.equal(calls[0].o.performer, 'Band');
  assert.equal(calls[0].o.duration, 200);
  assert.ok(calls[0].o.thumbnail);
  assert.equal(calls[0].o.caption, 'cap');
  assert.equal(calls[0].o.reply_markup, kb);
});

test('MP3 button: only under a single YouTube-style video', () => {
  const d = detectPlatform('https://youtu.be/dQw4w9WgXcQ');
  const video = [{ type: 'video', path: '/v.mp4' }];
  const kb = mp3Button('en', d, video);
  const button = kb.inline_keyboard[0][0];
  assert.equal(button.text, '🎵 MP3');
  assert.equal(button.callback_data, 'mp3:dQw4w9WgXcQ');
  assert.ok(MP3_CALLBACK.test(button.callback_data));
  assert.equal(mp3Button('en', d, [{ type: 'photo' }]), undefined);
  assert.equal(mp3Button('en', d, [...video, ...video]), undefined);
  assert.equal(mp3Button('en', { id: '12345' }, video), undefined);
  assert.equal(MP3_CALLBACK.test('mp3:bad'), false);
  assert.equal(MP3_CALLBACK.test('mp3:dQw4w9WgXcQ/../x'), false);
});

function setup({ enqueueError } = {}) {
  const enqueued = [];
  const replies = [];
  const mediaService = {
    async enqueue(_ctx, ds) {
      if (enqueueError) throw enqueueError;
      enqueued.push(...ds);
    },
  };
  const command = createMp3Command({ logger: { info() {} }, mediaService });
  const ctx = (text, reply_to_message) => ({
    lang: 'en',
    from: { id: 1 },
    message: { text, entities: [], reply_to_message },
    reply: async (t) => replies.push(t),
  });
  return { command, ctx, enqueued, replies, mediaService };
}

test('/mp3: queues YouTube links as audio; explains usage and other sites', async () => {
  const s = setup();
  await s.command(s.ctx('/mp3'));
  assert.match(s.replies.pop(), /Send \/mp3 followed by a YouTube link/);

  await s.command(s.ctx('/mp3 https://youtu.be/dQw4w9WgXcQ https://www.tiktok.com/@u/video/7234567890123456789'));
  assert.equal(s.enqueued.length, 1);
  assert.equal(s.enqueued[0].platform, 'youtube');
  assert.equal(s.enqueued[0].audio, true);
  assert.match(s.replies.pop(), /YouTube links only/);

  // as a reply to a message that has the link
  await s.command(s.ctx('/mp3', { text: 'look https://www.youtube.com/shorts/sSM9J5YH_60', entities: [] }));
  assert.equal(s.enqueued[1].id, 'sSM9J5YH_60');
  assert.equal(s.enqueued[1].audio, true);

  const busy = setup({ enqueueError: new BusyError() });
  await busy.command(busy.ctx('/mp3 https://youtu.be/dQw4w9WgXcQ'));
  assert.match(busy.replies[0], /^⚠️/);
});

test('MP3 button press: checks the ID, queues audio, answers the button', async () => {
  const s = setup();
  const answers = [];
  const press = (data, mediaService = s.mediaService) =>
    createMp3Callback({ mediaService })({ lang: 'en', from: { id: 1 }, callbackQuery: { data }, answerCallbackQuery: async (o) => answers.push(o) });

  await press('mp3:dQw4w9WgXcQ');
  assert.equal(s.enqueued[0].audio, true);
  assert.equal(s.enqueued[0].id, 'dQw4w9WgXcQ');
  assert.match(answers.pop().text, /Making the MP3/);

  await press('mp3:not-an-id');
  assert.equal(s.enqueued.length, 1);
  assert.match(answers.pop().text, /Unknown/);

  await press('mp3:dQw4w9WgXcQ', {
    async enqueue() {
      throw new BusyError();
    },
  });
  assert.equal(answers.pop().show_alert, true);
});
