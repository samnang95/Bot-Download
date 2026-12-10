import { InputFile } from 'grammy';

/**
 * Send downloaded media back to the chat.
 * One item -> sendVideo/sendPhoto (a GIF -> sendAnimation, so it loops like a GIF);
 * several -> albums of up to 10 (albums can't hold animations: GIFs go in as videos).
 */
export async function sendMedia(ctx, items, { caption, replyMarkup } = {}) {
  if (items.length === 1) {
    const [item] = items;
    const file = new InputFile(item.path, item.filename);
    const extra = { caption, ...(replyMarkup && { reply_markup: replyMarkup }) };
    if (item.type === 'audio') return ctx.replyWithAudio(file, { ...extra, ...audioMeta(item) });
    if (item.type === 'video' && item.animation) return ctx.replyWithAnimation(file, { ...extra, ...gifMeta(item) });
    return item.type === 'video'
      ? ctx.replyWithVideo(file, { ...extra, ...videoMeta(item) })
      : ctx.replyWithPhoto(file, extra);
  }

  for (let i = 0; i < items.length; i += 10) {
    const chunk = items.slice(i, i + 10);
    // Telegram albums need 2-10 items: send a leftover single item on its own.
    if (chunk.length === 1) {
      await sendMedia(ctx, chunk, { caption: i === 0 ? caption : undefined });
      continue;
    }
    const group = chunk.map((item, idx) => ({
      type: item.type,
      media: new InputFile(item.path),
      ...(i === 0 && idx === 0 && caption ? { caption } : {}),
      ...(item.type === 'video' ? videoMeta(item) : {}),
    }));
    await ctx.replyWithMediaGroup(group);
  }
}

/** Title, artist, length and cover art shown in Telegram's music player. */
function audioMeta(item) {
  return {
    ...(item.title && { title: item.title.slice(0, 256) }),
    ...(item.performer && { performer: item.performer.slice(0, 256) }),
    ...(item.duration && { duration: item.duration }),
    ...(item.thumbnail && { thumbnail: new InputFile(item.thumbnail) }),
  };
}

function gifMeta(item) {
  const { supports_streaming, ...meta } = videoMeta(item);
  return meta;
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
