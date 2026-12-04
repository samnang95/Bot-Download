import { PlatformNotReadyError } from '../errors/index.js';
import { createFacebookProvider } from './facebook.js';
import { createInstagramProvider } from './instagram.js';
import { createTikTokProvider } from './tiktok.js';
import { createXProvider } from './x.js';

/**
 * Provider registry. Only enabled platforms download; others are detected
 * but answered with "coming soon". Add a provider here to enable a platform.
 */
export function createProviderRegistry({ config }) {
  const providers = new Map([
    ['facebook', createFacebookProvider({ config })],
    ['tiktok', createTikTokProvider({ config })],
    ['instagram', createInstagramProvider({ config })],
    ['x', createXProvider({ config })],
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
