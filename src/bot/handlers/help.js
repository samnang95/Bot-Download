export function helpHandler(ctx) {
  return ctx.reply(
    `How to use:\n` +
      `1. On Facebook, tap Share → Copy link on a public post, video or reel.\n` +
      `2. Paste the link here.\n` +
      `3. I'll reply with the video or photo(s).\n\n` +
      `What works:\n` +
      `• Public videos and reels (including fb.watch and share links).\n` +
      `• Public photo posts (up to 30 photos) and posts with both photos and videos.\n` +
      `• Public photo albums (facebook.com/media/set/?set=…).\n` +
      `• The post's text is added as the caption.\n\n` +
      `What doesn't work:\n` +
      `• Private, friends-only and group posts, and stories (they need a login).\n` +
      `• Text-only posts.\n` +
      `• Videos larger than 50 MB (Telegram's bot limit).\n\n` +
      `Tip: if you can't see a post in a private/incognito browser window, I can't save it.\n\n` +
      `Please only save content you have the right to use.\n\n` +
      `Commands:\n/start - welcome message\n/help - this message`,
  );
}
