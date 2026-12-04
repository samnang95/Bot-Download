export function helpHandler(ctx) {
  return ctx.reply(
    `How to use: tap Share → Copy link on a public post, then paste the link here.\n\n` +
      `Facebook:\n` +
      `• Videos, reels and live replays (including fb.watch and share links).\n` +
      `• Photo posts (up to 30 photos), posts with photos and videos, public albums.\n\n` +
      `TikTok:\n` +
      `• Videos (including vm.tiktok.com / vt.tiktok.com short links).\n` +
      `• Photo slideshows (the photos).\n\n` +
      `Instagram:\n` +
      `• Reels and videos.\n` +
      `• Photo posts and carousels (up to 20 photos and videos, in order).\n` +
      `• Stories need a login, so they can't be saved.\n\n` +
      `X (Twitter):\n` +
      `• Videos, GIFs and photos (full size), including t.co links.\n` +
      `• Sensitive (age-restricted) posts and protected accounts need a login.\n\n` +
      `The post's text is added as the caption.\n\n` +
      `What doesn't work:\n` +
      `• Private, friends-only and group posts, and stories (they need a login).\n` +
      `• LIVE broadcasts while they are live.\n` +
      `• Posts blocked in the bot's country.\n` +
      `• Videos over 50 MB even at 360p (Telegram's bot limit). Larger videos are sent as a smaller version.\n\n` +
      `Tip: if you can't see a post in a private/incognito browser window, I can't save it.\n\n` +
      `Please only save content you have the right to use.\n\n` +
      `Commands:\n/start - welcome message\n/help - this message\n/quality - choose video quality (1080p, 720p, 480p, 360p)`,
  );
}
