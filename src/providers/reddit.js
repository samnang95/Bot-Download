import { BROWSER_HEADERS, httpGet } from '../engines/http.js';
import { DownloadError, DownloadTimeoutError, NoMediaError, PrivateContentError } from '../errors/index.js';
import { resolveShortLink as defaultResolve } from '../services/linkResolver.js';
import { withLogin } from '../services/cookies.js';
import { downloadMediaList, hostAllowed } from './common/direct.js';
import { downloadVideoAdaptive, reducedNote } from './common/media.js';
import { addNote } from '../i18n/index.js';

const MEDIA_HOSTS = ['redd.it'];
const MAX_ITEMS = 20;
const LOGIN_NEEDED = 'error.reddit.login';

export const isAllowedRedditMedia = (url) => hostAllowed(url, MEDIA_HOSTS);
export const canonicalRedditUrl = (id) => `https://www.reddit.com/comments/${id}/`;
const jsonUrl = (id) => `https://www.reddit.com/comments/${id}/.json?raw_json=1&limit=1`;

/** The post object from Reddit's JSON answer for a post page ([post listing, comments]). */
export function redditPost(json) {
  const post = Array.isArray(json) ? json[0]?.data?.children?.[0]?.data : null;
  return post && typeof post === 'object' ? post : null;
}

const isGifUrl = (u) => /\.gif(?:$|\?)/i.test(u);

/**
 * Media of a post, in order: gallery items, a video (yt-dlp), or a single image / GIF.
 * A crosspost uses the original post's media. Returns { entries, total, video }.
 */
export function redditMedia(post) {
  const src = Array.isArray(post?.crosspost_parent_list) && post.crosspost_parent_list[0] ? post.crosspost_parent_list[0] : post;
  if (!src) return { entries: [], total: 0, video: false };

  if (src.is_video || src.secure_media?.reddit_video || src.media?.reddit_video) return { entries: [], total: 1, video: true };

  if (src.is_gallery && Array.isArray(src.gallery_data?.items)) {
    const meta = src.media_metadata ?? {};
    const entries = [];
    for (const it of src.gallery_data.items) {
      const m = meta[it?.media_id];
      if (!m || m.status !== 'valid') continue;
      const s = m.s ?? {};
      if (m.e === 'AnimatedImage') {
        if (s.mp4 && isAllowedRedditMedia(s.mp4)) entries.push({ type: 'gif-video', url: s.mp4 });
        else if (s.gif && isAllowedRedditMedia(s.gif)) entries.push({ type: 'gif', url: s.gif });
      } else if (s.u && isAllowedRedditMedia(s.u)) entries.push({ type: 'photo', url: s.u });
    }
    return { entries: entries.slice(0, MAX_ITEMS), total: src.gallery_data.items.length, video: false };
  }

  const url = src.url_overridden_by_dest ?? src.url;
  if (typeof url === 'string' && isAllowedRedditMedia(url) && /^https:\/\/i\.redd\.it\//.test(url)) {
    if (isGifUrl(url)) {
      // Reddit also offers the GIF as a much smaller MP4.
      const mp4 = src.preview?.images?.[0]?.variants?.mp4?.source?.url;
      return { entries: [mp4 && isAllowedRedditMedia(mp4) ? { type: 'gif-video', url: mp4 } : { type: 'gif', url }], total: 1, video: false };
    }
    return { entries: [{ type: 'photo', url }], total: 1, video: false };
  }
  return { entries: [], total: 0, video: false };
}

/**
 * Reddit provider. Reddit shows posts only to logged-in visitors, so everything needs the
 * login, except a direct i.redd.it image link. Videos (with sound) come through yt-dlp.
 */
export function createRedditProvider({
  config,
  get = httpGet,
  resolveShortLink = defaultResolve,
  download = (url, dir, opts) => downloadVideoAdaptive(url, dir, config, opts),
}) {
  return {
    id: 'reddit',
    name: 'Reddit',

    async fetch(detection, dir, options = {}) {
      if (detection.kind === 'image') {
        const type = isGifUrl(detection.url) ? 'gif' : 'photo';
        return downloadMediaList([{ type, url: detection.url }], dir, config, { get, isAllowed: isAllowedRedditMedia });
      }
      const { login } = options;
      if (!login) throw new PrivateContentError({ key: LOGIN_NEEDED });
      const authGet = withLogin(get, login);

      // Share links (/r/…/s/…, v.redd.it) are followed with the login, checking every hop.
      const resolved = await resolveShortLink(detection, {
        request: async (url) => {
          const { status, location } = await authGet(url, { readBody: false, timeoutMs: 10_000 });
          return { status, location };
        },
      });
      if (resolved.kind !== 'post') throw new NoMediaError('error.notFound');

      let res;
      try {
        res = await authGet(jsonUrl(resolved.id), { maxBytes: 4 * 1024 * 1024, headers: { ...BROWSER_HEADERS, Accept: 'application/json' } });
      } catch (err) {
        if (err.timedOut) throw new DownloadTimeoutError();
        throw new DownloadError('reddit request failed', { cause: err });
      }
      if (res.status === 401 || res.status === 403) throw new PrivateContentError({ key: LOGIN_NEEDED });
      if (res.status === 404) throw new NoMediaError('error.notFound');
      if (res.status === 429) throw new DownloadError('upstream rate limited', { upstream: 429 });
      if (res.status !== 200) throw new DownloadError(`reddit request failed: HTTP ${res.status}`);
      let post;
      try {
        post = redditPost(JSON.parse(res.body.toString('utf8')));
      } catch {
        // A login page instead of JSON: the cookies are no longer valid.
        throw new PrivateContentError({ key: LOGIN_NEEDED });
      }
      if (!post) throw new NoMediaError('error.notFound');

      const { entries, total, video } = redditMedia(post);
      let items;
      if (video) {
        const result = await download(canonicalRedditUrl(resolved.id), dir, {
          extractors: ['Reddit'],
          maxHeight: options.maxHeight,
          maxItems: 1,
          noPlaylist: true,
          cookies: login.file,
        });
        items = result?.items ?? [];
        if (items.length === 0) throw new NoMediaError();
        if (result.reduced) addNote(items, reducedNote(result.height, config.maxFileSizeBytes));
      } else {
        if (entries.length === 0) throw new NoMediaError('error.reddit.noMedia');
        // GIFs Reddit already made into MP4 are plain looping videos.
        const list = entries.map((e) => (e.type === 'gif-video' ? { type: 'video', url: e.url, animation: true } : e));
        items = await downloadMediaList(list, dir, config, { get, isAllowed: isAllowedRedditMedia, total });
      }
      const title = typeof post.title === 'string' ? post.title.trim() : '';
      if (title) items.text = title;
      return items;
    },
  };
}

