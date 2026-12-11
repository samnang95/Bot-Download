import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const DAY_MS = 24 * 60 * 60 * 1000;
const SAVE_DELAY_MS = 5_000; // several sends close together: one write

/**
 * The cache key of a link: platform + kind + id, plus what was asked (MP3, or the video
 * quality). Hashed, so the file never holds links or post IDs.
 */
export function cacheKey(detection, { audio = false, maxHeight } = {}) {
  const what = audio ? 'mp3' : `q${maxHeight ?? ''}`;
  return createHash('sha256').update(`${detection.platform}|${detection.kind}|${detection.id}|${what}`).digest('hex').slice(0, 32);
}

/**
 * Media already sent once, remembered by Telegram file_id: the same link sent again is
 * answered at once, with no download and no upload. Entries expire after `days` days
 * (a post deleted at its source stops being served) and the oldest are dropped past
 * maxEntries. Saved in DATA_DIR/media-cache.json so it survives restarts.
 * Stored per entry: the file_ids, media types, caption text and notes. No user IDs.
 */
export function createMediaCache({ dataDir, logger, days = 7, maxEntries = 2000, now = Date.now }) {
  const file = path.join(dataDir, 'media-cache.json');
  const ttl = days * DAY_MS;
  let entries = new Map();
  let timer = null;
  let saving = Promise.resolve();

  const fresh = (e) => e && now() - e.savedAt < ttl;

  async function save() {
    await mkdir(dataDir, { recursive: true });
    const tmp = `${file}.tmp`;
    await writeFile(tmp, JSON.stringify(Object.fromEntries(entries)), { mode: 0o600 });
    await rename(tmp, file);
  }

  function scheduleSave() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      saving = saving.then(save).catch((err) => logger?.error({ err: err.message }, 'could not save media cache'));
    }, SAVE_DELAY_MS);
    timer.unref?.();
  }

  return {
    enabled: days > 0,

    async load() {
      try {
        const data = JSON.parse(await readFile(file, 'utf8'));
        entries = new Map(Object.entries(data && typeof data === 'object' ? data : {}).filter(([, e]) => fresh(e)));
      } catch (err) {
        if (err.code !== 'ENOENT') logger?.warn({ err: err.message }, 'could not read media cache, starting fresh');
        entries = new Map();
      }
    },

    /** Items ready to send again ({ type, fileId, animation? } + text/notes), or null. */
    get(key) {
      if (!(days > 0)) return null;
      const e = entries.get(key);
      if (!fresh(e)) {
        if (e) entries.delete(key);
        return null;
      }
      const items = e.items.map((i) => ({ ...i }));
      if (e.text) items.text = e.text;
      if (e.notes?.length) items.notes = e.notes;
      if (e.note) items.note = e.note;
      return items;
    },

    /**
     * Remember what was sent: items (as downloaded) and the messages Telegram returned,
     * in the same order. Nothing is stored unless every item got a file_id.
     */
    set(key, items, fileIds) {
      if (!(days > 0) || fileIds.length !== items.length || fileIds.some((id) => typeof id !== 'string' || !id)) return false;
      entries.delete(key); // re-insert: Map order = oldest first
      entries.set(key, {
        savedAt: now(),
        items: items.map((item, i) => ({
          type: item.type,
          fileId: fileIds[i],
          ...(item.animation && { animation: true }),
          ...(item.width && { width: item.width }),
          ...(item.height && { height: item.height }),
          ...(item.duration && { duration: item.duration }),
          ...(item.title && { title: item.title }),
          ...(item.performer && { performer: item.performer }),
        })),
        ...(items.text && { text: items.text }),
        ...(items.notes?.length && { notes: items.notes }),
        ...(items.note && { note: items.note }),
      });
      while (entries.size > maxEntries) entries.delete(entries.keys().next().value);
      scheduleSave();
      return true;
    },

    /** Forget an entry (e.g. Telegram no longer accepts its file_id). */
    delete(key) {
      if (entries.delete(key)) scheduleSave();
    },

    get size() {
      return entries.size;
    },

    /** Write pending changes now (on shutdown). */
    async flush() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
        saving = saving.then(save).catch((err) => logger?.error({ err: err.message }, 'could not save media cache'));
      }
      await saving;
    },
  };
}
