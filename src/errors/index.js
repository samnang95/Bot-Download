import { t } from '../i18n/index.js';

/**
 * Typed errors. Each one carries a safe, user-facing message as a key (translated with t()),
 * plus its English text in userMessage (for logs and tests).
 * Anything that is NOT an AppError is treated as a bug: users get a generic reply.
 */
export class AppError extends Error {
  constructor(message, { key = 'error.generic', params = {}, userMessage, cause, ...meta } = {}) {
    super(message, { cause });
    this.name = this.constructor.name;
    this.key = key;
    this.params = params;
    this.userMessage = userMessage ?? t('en', key, params);
    this.meta = meta;
  }
}

/** key: a message key (default: generic "link not supported"). */
export class UnsupportedUrlError extends AppError {
  constructor(key = 'error.unsupportedUrl') {
    super('unsupported url', { key });
  }
}

export class PlatformNotReadyError extends AppError {
  constructor(platformName) {
    super(`platform not enabled: ${platformName}`, { key: 'error.platformNotReady', params: { platform: platformName } });
  }
}

/** No downloadable media: photo-only post, text post, or a post we can't see without login. */
export class NoMediaError extends AppError {
  constructor(key = 'error.noMedia', opts = {}) {
    super('no media found', { key, ...opts });
  }
}

export class PrivateContentError extends AppError {
  constructor(opts = {}) {
    super('content requires login', { key: 'error.private', ...opts });
  }
}

export class MediaTooLargeError extends AppError {
  constructor(maxBytes, opts = {}) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    super('media too large', { key: 'error.tooLarge', params: { mb }, maxBytes, ...opts });
  }
}

export class DownloadTimeoutError extends AppError {
  constructor(opts = {}) {
    super('download timed out', { key: 'error.timeout', ...opts });
  }
}

export class DownloadError extends AppError {
  constructor(message = 'download failed', opts = {}) {
    super(message, { key: 'error.download', ...opts });
  }
}

export class RegionBlockedError extends AppError {
  constructor() {
    super('region blocked', { key: 'error.regionBlocked' });
  }
}

export class LiveStreamError extends AppError {
  constructor() {
    super('live stream', { key: 'error.live' });
  }
}

export class ShuttingDownError extends AppError {
  constructor() {
    super('shutting down', { key: 'error.shuttingDown' });
  }
}

export class RateLimitedError extends AppError {
  constructor(retryAfterSec) {
    super('rate limited', { key: 'error.rateLimited', params: { seconds: retryAfterSec }, retryAfterSec });
  }
}

export class BusyError extends AppError {
  constructor() {
    super('user busy', { key: 'error.busy' });
  }
}

/** The message to show the user, in their language. */
export function userMessageFor(err, lang = 'en') {
  return err instanceof AppError ? t(lang, err.key, err.params) : t(lang, 'error.generic');
}
