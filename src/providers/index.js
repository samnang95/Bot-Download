import { PlatformNotReadyError } from '../errors/index.js';
import { createFacebookProvider } from './facebook.js';
import { createInstagramProvider } from './instagram.js';
import { createPinterestProvider } from './pinterest.js';
import { createThreadsProvider } from './threads.js';
import { createLinkedInProvider } from './linkedin.js';
import { createSnapchatProvider } from './snapchat.js';
import { createTumblrProvider } from './tumblr.js';
import { createRedditProvider } from './reddit.js';
import { createTikTokProvider } from './tiktok.js';
import { createXProvider } from './x.js';
import { createYouTubeProvider } from './youtube.js';
import { createImgurProvider } from './imgur.js';
import { YTDLP_SITES, createYtDlpSiteProvider } from './sites.js';

export function createProviderRegistry({ config }) {
  const providers = new Map([
    ['facebook', createFacebookProvider({ config })],
    ['tiktok', createTikTokProvider({ config })],
    ['instagram', createInstagramProvider({ config })],
    ['x', createXProvider({ config })],
    ['youtube', createYouTubeProvider({ config })],
    ['pinterest', createPinterestProvider({ config })],
    ['threads', createThreadsProvider({ config })],
    ['linkedin', createLinkedInProvider({ config })],
    ['snapchat', createSnapchatProvider({ config })],
    ['tumblr', createTumblrProvider({ config })],
    ['reddit', createRedditProvider({ config })],
    ...YTDLP_SITES.map((site) => [site.id, createYtDlpSiteProvider(site, { config })]),
    ['imgur', createImgurProvider({ config })],
  ]);

  return {
    get(detection) {
      const p = providers.get(detection.platform);
      if (!p) throw new PlatformNotReadyError(detection.platformName);
      return p;
    },
    enabled: () => [...providers.values()].map((p) => p.name),
  };
}
