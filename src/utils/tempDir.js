import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';

/**
 * Create a private temp directory under baseDir, run fn(dir), and always delete it afterwards.
 */
export async function withTempDir(baseDir, fn) {
  const dir = await mkdtemp(path.join(baseDir, 'job-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
