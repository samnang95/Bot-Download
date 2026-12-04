/**
 * Typed errors. Each one carries a safe, user-facing message.
 * Anything that is NOT an AppError is treated as a bug: users get a generic reply.
 */
export class AppError extends Error {
  constructor(message, { userMessage, cause, ...meta } = {}) {
    super(message, { cause });
    this.name = this.constructor.name;
    this.userMessage = userMessage ?? 'Something went wrong. Please try again later.';
    this.meta = meta;
  }
}

export class UnsupportedUrlError extends AppError {
  constructor(userMessage = "That link isn't supported. Send a link to a public Facebook, TikTok, Instagram or X (Twitter) post.") {
    super('unsupported url', { userMessage });
  }
}

export class PlatformNotReadyError extends AppError {
  constructor(platformName) {
    super(`platform not enabled: ${platformName}`, {
      userMessage: `${platformName} support is coming soon. For now I can save public Facebook, TikTok, Instagram and X (Twitter) posts.`,
    });
  }
}

/** No downloadable media: photo-only post, text post, or a post we can't see without login. */
export class NoMediaError extends AppError {
  constructor(userMessage, opts = {}) {
    super('no media found', {
      userMessage:
        userMessage ??
        "I couldn't find a public video or photo there.\n\n" +
          '• The post may be private, deleted, or only visible after logging in.\n' +
          "• Tip: open the link in a private/incognito browser window. If you can't see it there, I can't either.",
      ...opts,
    });
  }
}

export class PrivateContentError extends AppError {
  constructor(opts = {}) {
    super('content requires login', {
      userMessage: 'That content is private or needs a login, so I can\'t save it. Only public posts work.',
      ...opts,
    });
  }
}

export class MediaTooLargeError extends AppError {
  constructor(maxBytes, opts = {}) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    super('media too large', {
      userMessage: `That video is too large to send through Telegram (limit ${mb} MB).`,
      maxBytes,
      ...opts,
    });
  }
}

export class DownloadTimeoutError extends AppError {
  constructor(opts = {}) {
    super('download timed out', {
      userMessage: 'The download took too long and was stopped. The video may be too long. Please try a shorter one.',
      ...opts,
    });
  }
}

export class DownloadError extends AppError {
  constructor(message = 'download failed', opts = {}) {
    super(message, {
      userMessage: "I couldn't download that right now. Please try again in a few minutes.",
      ...opts,
    });
  }
}

export class RegionBlockedError extends AppError {
  constructor() {
    super('region blocked', {
      userMessage:
        "The site blocks this post for the country/network the bot runs in, so I can't download it. " +
        'Other posts usually still work.',
    });
  }
}

export class LiveStreamError extends AppError {
  constructor() {
    super('live stream', {
      userMessage: "That's a live broadcast, which can't be saved while it's live. Try again after it ends.",
    });
  }
}

export class ShuttingDownError extends AppError {
  constructor() {
    super('shutting down', { userMessage: 'The bot is restarting. Please send your link again in a minute.' });
  }
}

export class RateLimitedError extends AppError {
  constructor(retryAfterSec) {
    super('rate limited', {
      userMessage: `You're sending links too fast. Please wait ${retryAfterSec}s and try again.`,
      retryAfterSec,
    });
  }
}

export class BusyError extends AppError {
  constructor(userMessage = "I'm still working on your previous link. Please wait for it to finish.") {
    super('user busy', { userMessage });
  }
}

export function userMessageFor(err) {
  return err instanceof AppError ? err.userMessage : 'Something went wrong. Please try again later.';
}
