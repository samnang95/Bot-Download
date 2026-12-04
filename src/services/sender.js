import { InputFile } from 'grammy';

/**
 * Send downloaded media back to the chat.
 * One item -> sendVideo/sendPhoto; several -> one album (max 10 per album).
 */
export async function sendMedia(ctx, items, { caption } = {}) {
  if (items.length === 1) {
    const [item] = items;
    const file = new InputFile(item.path);
    return item.type === 'video'
      ? ctx.replyWithVideo(file, { caption, ...videoMeta(item) })
      : ctx.replyWithPhoto(file, { caption });
  }

  for (let i = 0; i < items.length; i += 10) {
    const group = items.slice(i, i + 10).map((item, idx) => ({
      type: item.type,
      media: new InputFile(item.path),
      ...(i === 0 && idx === 0 && caption ? { caption } : {}),
      ...(item.type === 'video' ? videoMeta(item) : {}),
    }));
    await ctx.replyWithMediaGroup(group);
  }
}

/** Dimensions/duration let Telegram show the right aspect ratio (e.g. vertical reels). */
function videoMeta(item) {
  return {
    supports_streaming: true,
    ...(item.width && { width: item.width }),
    ...(item.height && { height: item.height }),
    ...(item.duration && { duration: item.duration }),
  };
}
