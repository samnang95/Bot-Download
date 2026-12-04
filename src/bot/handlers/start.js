export function startHandler(ctx) {
  const name = ctx.from?.first_name ?? 'there';
  return ctx.reply(
    `Hi ${name}! 👋\n\n` +
      `Send me a link to a public Facebook video, reel or photo post and I'll send the media back to you.\n\n` +
      `Instagram, TikTok and LinkedIn are coming soon.\n` +
      `Type /help for details.`,
  );
}
