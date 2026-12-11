import path from 'node:path';
import { z } from 'zod';

/** Thrown when environment configuration is missing or invalid. */
export class ConfigError extends Error {
  constructor(issues) {
    super(`Invalid configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

// Empty strings in .env should count as "not set" so defaults apply.
const emptyToUndefined = (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const optional = (schema) => z.preprocess(emptyToUndefined, schema);

const schema = z.object({
  BOT_TOKEN: optional(
    z
      .string({ error: 'BOT_TOKEN is required (get one from @BotFather)' })
      .trim()
      .regex(/^\d+:[A-Za-z0-9_-]{30,}$/, 'BOT_TOKEN does not look like a valid Telegram bot token'),
  ),

  NODE_ENV: optional(z.enum(['development', 'production', 'test']).default('development')),

  LOG_LEVEL: optional(
    z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  ),

  ALLOWED_USER_IDS: optional(
    z
      .string()
      .transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean))
      .pipe(z.array(z.string().regex(/^\d+$/, 'ALLOWED_USER_IDS must be numeric IDs')))
      .transform((ids) => ids.map(Number))
      .default([]),
  ),

  // Users whose downloads may use the login cookies (data/cookies/*.txt). Empty: nobody.
  LOGIN_USER_IDS: optional(
    z
      .string()
      .transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean))
      .pipe(z.array(z.string().regex(/^\d+$/, 'LOGIN_USER_IDS must be numeric IDs')))
      .transform((ids) => ids.map(Number))
      .default([]),
  ),

  MAX_FILE_SIZE_MB: optional(z.coerce.number().positive().max(2000).default(50)),
  DOWNLOAD_TIMEOUT_MS: optional(z.coerce.number().int().min(1000).default(120_000)),
  RATE_LIMIT_PER_MINUTE: optional(z.coerce.number().int().positive().default(5)),
  TEMP_DIR: optional(z.string().default('./tmp')),
  YTDLP_PATH: optional(z.string().default('yt-dlp')),
  // Update yt-dlp once a day (sites change often and yt-dlp fixes them quickly).
  YTDLP_AUTO_UPDATE: optional(z.enum(['true', 'false']).default('true')),
  FFMPEG_PATH: optional(z.string().default('ffmpeg')),
  FFPROBE_PATH: optional(z.string().default('ffprobe')),
  MAX_CONCURRENT_DOWNLOADS: optional(z.coerce.number().int().min(1).max(10).default(2)),
  MAX_VIDEO_HEIGHT: optional(z.coerce.number().pipe(z.union([z.literal(360), z.literal(480), z.literal(720), z.literal(1080)])).default(720)),
  DATA_DIR: optional(z.string().default('./data')),
  // Same link again within this many days: the saved files are re-sent at once. 0 = off.
  MEDIA_CACHE_DAYS: optional(z.coerce.number().min(0).max(30).default(7)),
  COOKIES_DIR: optional(z.string().optional()),
});

/**
 * Validate an env-like object and return a frozen, typed config.
 * Pure function: easy to unit test without touching process.env.
 */
export function parseConfig(env) {
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  const e = result.data;
  return Object.freeze({
    botToken: e.BOT_TOKEN,
    env: e.NODE_ENV,
    isProduction: e.NODE_ENV === 'production',
    logLevel: e.LOG_LEVEL,
    allowedUserIds: Object.freeze(e.ALLOWED_USER_IDS),
    maxFileSizeBytes: Math.floor(e.MAX_FILE_SIZE_MB * 1024 * 1024),
    downloadTimeoutMs: e.DOWNLOAD_TIMEOUT_MS,
    rateLimitPerMinute: e.RATE_LIMIT_PER_MINUTE,
    tempDir: path.resolve(e.TEMP_DIR),
    ytdlpPath: e.YTDLP_PATH,
    ytdlpAutoUpdate: e.YTDLP_AUTO_UPDATE === 'true',
    ffmpegPath: e.FFMPEG_PATH,
    ffprobePath: e.FFPROBE_PATH,
    maxConcurrentDownloads: e.MAX_CONCURRENT_DOWNLOADS,
    maxVideoHeight: e.MAX_VIDEO_HEIGHT,
    dataDir: path.resolve(e.DATA_DIR),
    mediaCacheDays: e.MEDIA_CACHE_DAYS,
    loginUserIds: Object.freeze(e.LOGIN_USER_IDS),
    cookiesDir: path.resolve(e.COOKIES_DIR ?? path.join(e.DATA_DIR, 'cookies')),
  });
}

let cached;

/** Load .env (if present) once, validate, and cache the result. */
export function getConfig() {
  if (!cached) {
    try {
      process.loadEnvFile(); // built into Node >= 20.12; real env vars take precedence
    } catch (err) {
      if (err.code !== 'ENOENT') throw err; // missing .env is fine (e.g. in production)
    }
    cached = parseConfig(process.env);
  }
  return cached;
}

/** Config summary that is safe to log: never includes secrets. */
export function safeSummary(config) {
  const { botToken, ...rest } = config;
  return { ...rest, botToken: botToken ? `${botToken.split(':')[0]}:***` : undefined };
}
