import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Per-user settings (only the video quality), saved to a small JSON file so they
 * survive restarts. Stored data: Telegram user ID -> { quality }. Nothing else.
 */
export function createUserPrefs({ dataDir, logger, defaults = {} }) {
  const file = path.join(dataDir, 'prefs.json');
  let prefs = {};
  let saving = Promise.resolve();

  async function save() {
    // Write to a temp file, then rename: the file is never half-written.
    await mkdir(dataDir, { recursive: true });
    const tmp = `${file}.tmp`;
    await writeFile(tmp, JSON.stringify(prefs), { mode: 0o600 });
    await rename(tmp, file);
  }

  return {
    async load() {
      try {
        const data = JSON.parse(await readFile(file, 'utf8'));
        prefs = data && typeof data === 'object' ? data : {};
      } catch (err) {
        if (err.code !== 'ENOENT') logger?.warn({ err }, 'could not read prefs, starting fresh');
        prefs = {};
      }
    },
    get(userId) {
      return { ...defaults, ...prefs[userId] };
    },
    /** Update and save (saves run one after another). */
    set(userId, patch) {
      prefs[userId] = { ...prefs[userId], ...patch };
      saving = saving.then(save).catch((err) => logger?.error({ err }, 'could not save prefs'));
      return saving;
    },
  };
}
