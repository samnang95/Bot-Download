import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { addNote, languageFor, mergeNotes, note, t } from '../src/i18n/index.js';
import { en, km } from '../src/i18n/messages.js';
import { MediaTooLargeError, NoMediaError, PlatformNotReadyError, userMessageFor } from '../src/errors/index.js';
import { buildCaption } from '../src/services/mediaService.js';
import { createUrlHandler } from '../src/bot/handlers/url.js';
import { createProviderRegistry } from '../src/providers/index.js';
import { createLanguageCallback, createLanguageCommand, LANGUAGE_CALLBACK } from '../src/bot/handlers/language.js';
import { commandsFor } from '../src/bot/createBot.js';
import { createUserPrefs } from '../src/services/userPrefs.js';
import { reducedNote } from '../src/providers/common/media.js';

test('every English message has a Khmer translation with the same placeholders', () => {
  const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const key of Object.keys(en)) {
    assert.ok(typeof km[key] === 'string' && km[key].length > 0, `missing km: ${key}`);
    assert.deepEqual(placeholders(km[key]), placeholders(en[key]), `placeholders differ: ${key}`);
  }
});

test('t(): fills placeholders, falls back to English, then to the key', () => {
  assert.equal(t('en', 'error.rateLimited', { seconds: 30 }), "You're sending links too fast. Please wait 30s and try again.");
  assert.match(t('km', 'error.rateLimited', { seconds: 30 }), /30 វិនាទី/);
  assert.equal(t('fr', 'link.invalid'), en['link.invalid']);
  assert.equal(t('km', 'not.a.key'), 'not.a.key');
});

test('language: saved choice first, then the Telegram app language, else English', () => {
  const prefs = { get: (id) => (id === 1 ? { lang: 'en' } : {}) };
  assert.equal(languageFor({ from: { id: 1, language_code: 'km' } }, prefs), 'en'); // saved choice wins
  assert.equal(languageFor({ from: { id: 2, language_code: 'km' } }, prefs), 'km');
  assert.equal(languageFor({ from: { id: 2, language_code: 'fr' } }, prefs), 'en');
  assert.equal(languageFor({}, prefs), 'en');
});

test('errors are shown in the user language; English text stays on userMessage', () => {
  const err = new MediaTooLargeError(50 * 1024 * 1024);
  assert.match(err.userMessage, /limit 50 MB/);
  assert.match(userMessageFor(err, 'km'), /50 MB/);
  assert.notEqual(userMessageFor(err, 'km'), err.userMessage);
  assert.match(userMessageFor(new PlatformNotReadyError('LinkedIn'), 'km'), /^ការគាំទ្រ LinkedIn/);
  assert.equal(userMessageFor(new NoMediaError('error.x.unavailable'), 'km'), km['error.x.unavailable']);
  assert.equal(userMessageFor(new Error('bug'), 'km'), km['error.generic']);
});

test('caption notes are translated; English note text is kept for logs', () => {
  const items = addNote([], note('note.someOfItems', { n: 4, total: 5 }));
  addNote(items, reducedNote(480, 50 * 1024 * 1024));
  assert.equal(items.note, '4 of 5 items; smaller version (up to 480p): the best quality was over 50 MB');
  assert.equal(buildCaption('X', { text: 'hi', ...items }, 'en'), `hi\n\nSaved from X (${items.note})`);
  assert.equal(
    buildCaption('X', { text: 'hi', ...items }, 'km'),
    'hi\n\nរក្សាទុកពី X (4 ក្នុងចំណោម 5 ធាតុ; កំណែតូចជាង (រហូតដល់ 480p)៖ គុណភាពល្អបំផុតលើសពី 50 MB)',
  );
  const merged = mergeNotes([], items, { notes: [note('note.someOfPhotos', { n: 1, total: 2 })] });
  assert.equal(merged.notes.length, 3);
});

test('link handler answers in Khmer', async () => {
  const replies = [];
  const handler = createUrlHandler({
    logger: { info() {} },
    providers: createProviderRegistry({ config: {} }),
    mediaService: { async enqueue() {} },
  });
  const ctx = (text) => ({ lang: 'km', from: { id: 1 }, message: { text, entities: [] }, reply: async (r) => replies.push(r) });
  await handler(ctx('hello'));
  await handler(ctx('https://www.facebook.com/stories/123/abc/'));
  assert.equal(replies[0], km['link.none']);
  assert.match(replies[1], /^❌ មិនអាចរក្សាទុក Story របស់ Facebook/);
});

test('/language: buttons, saved choice, reply switches language', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tbot-test-'));
  const prefs = createUserPrefs({ dataDir: dir, defaults: { quality: 720 } });
  await prefs.load();

  let shown;
  await createLanguageCommand()({ lang: 'en', reply: async (text, opts) => (shown = { text, opts }) });
  assert.equal(shown.text, en['language.text']);
  const buttons = shown.opts.reply_markup.inline_keyboard.flat();
  assert.deepEqual(buttons.map((b) => [b.text, b.callback_data]), [['✅ English', 'lang:en'], ['ខ្មែរ', 'lang:km']]);
  assert.ok(LANGUAGE_CALLBACK.test('lang:km'));

  const answers = [];
  let edited;
  const ctx = {
    lang: 'en',
    from: { id: 7 },
    callbackQuery: { data: 'lang:km' },
    answerCallbackQuery: async (o) => answers.push(o.text),
    editMessageText: async (text) => (edited = text),
  };
  await createLanguageCallback({ prefs, logger: { info() {} } })(ctx);
  assert.equal(prefs.get(7).lang, 'km');
  assert.equal(prefs.get(7).quality, 720); // other settings kept
  assert.equal(answers[0], km['language.saved']);
  assert.equal(edited, km['language.text']);

  await createLanguageCallback({ prefs, logger: { info() {} } })({ ...ctx, callbackQuery: { data: 'lang:xx' } });
  assert.equal(prefs.get(7).lang, 'km', 'unknown languages are ignored');
});

test('command menu exists in both languages', () => {
  assert.deepEqual(commandsFor('en').map((c) => c.command), ['start', 'help', 'mp3', 'quality', 'language']);
  assert.equal(commandsFor('km')[4].description, km['cmd.language']);
  assert.equal(commandsFor('km')[2].description, km['cmd.mp3']);
});
