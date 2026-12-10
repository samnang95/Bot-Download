import { PlatformNotReadyError } from '../errors/index.js';
import { createFacebookProvider } from './facebook.js';
import { createInstagramProvider } from './instagram.js';
import { createPinterestProvider } from './pinterest.js';
import { createTikTokProvider } from './tiktok.js';
import { createXProvider } from './x.js';
import { createYouTubeProvider } from './youtube.js';

export function createProviderRegistry({ config }) {
  const providers = new Map([
    ['facebook', createFacebookProvider({ config })],
    ['tiktok', createTikTokProvider({ config })],
    ['instagram', createInstagramProvider({ config })],
    ['x', createXProvider({ config })],
    ['youtube', createYouTubeProvider({ config })],
    ['pinterest', createPinterestProvider({ config })],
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
