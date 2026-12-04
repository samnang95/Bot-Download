import pino from 'pino';

// Telegram tokens can leak via API URLs in error messages: https://api.telegram.org/bot<TOKEN>/...
const TOKEN_PATTERN = /\d{5,}:[A-Za-z0-9_-]{30,}/g;

export function scrubSecrets(value) {
  return typeof value === 'string' ? value.replace(TOKEN_PATTERN, '[REDACTED_TOKEN]') : value;
}

function errSerializer(err) {
  const s = pino.stdSerializers.err(err);
  if (!s) return s;
  return { ...s, message: scrubSecrets(s.message), stack: scrubSecrets(s.stack) };
}

/**
 * Create the app logger. Pretty output in development, JSON in production.
 * Known secret fields are redacted, and error messages/stacks are scrubbed.
 */
export function createLogger({ level = 'info', pretty = false } = {}) {
  return pino({
    level,
    redact: {
      paths: ['token', 'botToken', '*.token', '*.botToken', 'headers.authorization', '*.headers.authorization'],
      censor: '[REDACTED]',
    },
    serializers: { err: errSerializer, error: errSerializer },
    hooks: {
      // Also scrub plain-string log messages.
      logMethod(args, method) {
        method.apply(this, args.map(scrubSecrets));
      },
    },
    ...(pretty && {
      transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:HH:MM:ss' } },
    }),
  });
}
