# Bot-Download

A Telegram bot that saves media from **public** Facebook posts. Send it a link and it replies with the video or photos.

- Public videos and reels, including `fb.watch` and share links. Videos are converted to H.264 MP4 so every Telegram app can play them.
- Public photo posts (up to 30 full-size photos), posts with both photos and videos, and public albums (`/media/set/?set=…`).
- The post's text is added as the caption.
- Instagram, TikTok and LinkedIn links are recognized, and the bot replies that support is coming soon.

Only content that a logged-out visitor can see is supported. The bot never asks for or uses Facebook logins or cookies. Only save content you have the right to use.

## Requirements

- Node.js 20.12 or newer
- [yt-dlp](https://github.com/yt-dlp/yt-dlp) and ffmpeg (`brew install yt-dlp ffmpeg` on macOS)
- A bot token from [@BotFather](https://t.me/BotFather)

## Setup

```bash
npm install
cp .env.example .env   # then set BOT_TOKEN and ALLOWED_USER_IDS
npm run dev            # starts the bot (long polling) and restarts it when files change
```

`.env.example` explains every setting. Never commit `.env`.

## Scripts

| Command | What it does |
|---|---|
| `npm start` | Run the bot |
| `npm run dev` | Run the bot and restart it when files change |
| `npm test` | Run the tests (`node --test`) |

## How it works

```
Telegram message
  → handlers/url.js        find links, detect the platform (services/platformDetector.js)
  → services/mediaService  rate limit, queue, temp dir, status message
  → providers/facebook.js  follow share links (services/linkResolver.js), then:
       reel/video → yt-dlp (engines/ytdlp.js) → convert to H.264 if needed (engines/ffmpeg.js)
       post       → videos + photos (providers/facebookPhotos.js)
       album      → all photos of the set
  → services/sender.js     sendVideo / sendPhoto / album
  → temp files deleted
```

Security measures:

- Every redirect is checked against an allowlist of Facebook hosts.
- Images are downloaded only from `*.fbcdn.net` over HTTPS.
- yt-dlp runs without a shell, is limited to its Facebook extractors, and gets an environment without the bot token.
- Every download has a size limit and a time limit.
- Logs never contain the token or the links users send.

## Keeping it working

Facebook changes its site often. If downloads stop working, update yt-dlp first:

```bash
brew upgrade yt-dlp
```
