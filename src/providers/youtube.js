import { NoMediaError } from '../errors/index.js';
import { addNote } from '../i18n/index.js';
import { downloadVideoAdaptive, reducedNote } from './common/media.js';
import { parseBestRes } from '../engines/ytdlp.js';

const EXTRACTORS = ['youtube'];

export const canonicalYouTubeUrl = (id) => `https://www.youtube.com/watch?v=${id}`;

export function createYouTubeProvider({ config, download = (url, dir, opts) => downloadVideoAdaptive(url, dir, config, opts) }) {
  return {
    id: 'youtube',
    name: 'YouTube',

    async fetch(detection, dir, options = {}) {
      const result = await download(canonicalYouTubeUrl(detection.id), dir, {
        extractors: EXTRACTORS,
        maxHeight: options.maxHeight,
        maxItems: 1,
        noPlaylist: true,
        directOnly: true,
      });
      const items = result?.items ?? [];
      if (items.length === 0) throw new NoMediaError();
      if (result.title) items.text = result.title;
      // The size limit can rule out the higher qualities before downloading (YouTube lists
      // exact sizes), so the first try may already be smaller than asked: say so.
      const wanted = Math.min(options.maxHeight ?? config.maxVideoHeight ?? 720, parseBestRes(result.stdout) ?? Infinity);
      const got = items[0].sourceRes;
      if (result.reduced || (got && got < wanted)) {
        addNote(items, reducedNote(got && got < wanted ? got : result.height, config.maxFileSizeBytes));
      }
      return items;
    },
  };
}
