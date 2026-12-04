export function startHandler(ctx) {
  const name = ctx.from?.first_name ?? 'there';
  return ctx.reply(
    `Hi ${name}! 👋\n\n` +
      `Send me a link to a public Facebook, TikTok, Instagram or X (Twitter) post and I'll send the video or photos back to you.\n\n` +
      `LinkedIn is coming soon.\n` +
      `Type /help for details.`,
  );
}
