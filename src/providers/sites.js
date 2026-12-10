import { NoMediaError } from '../errors/index.js';
import { addNote } from '../i18n/index.js';
import { audioNote, downloadAudio, downloadImages, downloadVideoAdaptive, reducedNote } from './common/media.js';
import { hostAllowed } from './common/direct.js';
import { httpGet } from '../engines/http.js';
import { resolveShortLink as defaultResolve } from '../services/linkResolver.js';

/** The Vimeo player address (it works without a login); unlisted videos also need their hash. */
export function vimeoPlayerUrl(detection) {
  const u = new URL(detection.url);
  const hash = u.searchParams.get('h') ?? u.pathname.match(/^\/\d+\/([\da-f]{6,20})\/?$/)?.[1];
  return `https://player.vimeo.com/video/${detection.id}${hash ? `?h=${hash}` : ''}`;
}

/** The channel name of a Kick link: the first part of its path (the detector checked its shape). */
const kickChannel = (detection) => new URL(detection.url).pathname.split('/')[1];

/**
 * Video and audio sites read with yt-dlp. url(detection) gives the address yt-dlp opens
 * (rebuilt from the id, so nothing from the user's link but the id reaches yt-dlp).
 * audio: the site is music: the result is sent as an MP3.
 */
export const YTDLP_SITES = [
  { id: 'vimeo', name: 'Vimeo', extractors: ['vimeo'], url: vimeoPlayerUrl },
  { id: 'dailymotion', name: 'Dailymotion', extractors: ['dailymotion'], url: (d) => `https://www.dailymotion.com/video/${d.id}` },
  {
    id: 'twitch',
    name: 'Twitch',
    extractors: ['twitch:clips', 'twitch:vod'],
    url: (d) => (d.kind === 'clip' ? `https://clips.twitch.tv/${d.id}` : `https://www.twitch.tv/videos/${d.id}`),
  },
  {
    id: 'rumble',
    name: 'Rumble',
    extractors: ['Rumble', 'RumbleEmbed'],
    url: (d) => (d.kind === 'embed' ? `https://rumble.com/embed/${d.id}/` : `https://rumble.com/${d.id}`),
  },
  { id: 'streamable', name: 'Streamable', extractors: ['Streamable'], url: (d) => `https://streamable.com/${d.id}` },
  {
    id: 'kick',
    name: 'Kick',
    extractors: ['kick:clips', 'kick:vod'],
    url: (d) => `https://kick.com/${kickChannel(d)}/${d.kind === 'clip' ? 'clips' : 'videos'}/${d.id}`,
  },
  { id: 'vk', name: 'VK', extractors: ['vk'], url: (d) => `https://vk.com/video${d.id}` },
  { id: '9gag', name: '9GAG', extractors: ['9gag'], url: (d) => `https://9gag.com/gag/${d.id}`, photoFallback: ninegagPhotos },
  { id: 'soundcloud', name: 'SoundCloud', extractors: ['soundcloud'], audio: true, url: (d) => `https://soundcloud.com/${d.id}` },
  { id: 'mixcloud', name: 'Mixcloud', extractors: ['mixcloud'], audio: true, url: (d) => `https://www.mixcloud.com/${d.id}/` },
];

/** A 9GAG photo post (yt-dlp finds no video): the big image, else the smaller one. */
async function ninegagPhotos(detection, dir, { get }) {
  const isAllowed = (u) => hostAllowed(u, ['9cache.com']);
  for (const size of ['700b', '460s']) {
    const items = await downloadImages([{ url: `https://img-9gag-fun.9cache.com/photo/${detection.id}_${size}.jpg` }], dir, { isAllowed, get }).catch(() => []);
    if (items.length > 0) return items;
  }
  return [];
}

export function createYtDlpSiteProvider(
  site,
  {
    config,
    get = httpGet,
    resolveShortLink = defaultResolve,
    download = (url, dir, opts) => downloadVideoAdaptive(url, dir, config, opts),
    getAudio = (url, dir, opts) => downloadAudio(url, dir, config, opts),
  },
) {
  return {
    id: site.id,
    name: site.name,

    async fetch(link, dir, options = {}) {
      const detection = await resolveShortLink(link);
      const url = site.url(detection);
      if (site.audio) {
        const result = await getAudio(url, dir, { extractors: site.extractors });
        const items = result?.items ?? [];
        if (items.length === 0) throw new NoMediaError();
        if (result.kbps < 128) addNote(items, audioNote(result.kbps, config.maxFileSizeBytes));
        return items;
      }

      let result;
      try {
        result = await download(url, dir, { extractors: site.extractors, maxHeight: options.maxHeight, maxItems: 1, noPlaylist: true });
      } catch (err) {
        if (!(site.photoFallback && err instanceof NoMediaError)) throw err;
        const photos = await site.photoFallback(detection, dir, { get });
        if (photos.length === 0) throw err;
        return photos;
      }
      const items = result?.items ?? [];
      if (items.length === 0) throw new NoMediaError();
      if (result.title) items.text = result.title;
      if (result.reduced) addNote(items, reducedNote(result.height, config.maxFileSizeBytes));
      return items;
    },
  };
}
