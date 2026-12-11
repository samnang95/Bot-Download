import { InputFile } from 'grammy';

/** The file to send: a Telegram file_id (already uploaded once: no upload needed) or the local file. */
const fileOf = (item) => item.fileId ?? new InputFile(item.path, item.filename);

/**
 * Send downloaded media back to the chat.
 * One item -> sendVideo/sendPhoto (a GIF -> sendAnimation, so it loops like a GIF);
 * several -> albums of up to 10 (albums can't hold animations: GIFs go in as videos).
 * Returns the sent messages, one per item, in order.
 */
export async function sendMedia(ctx, items, { caption, replyMarkup } = {}) {
  if (items.length === 1) {
    const [item] = items;
    const file = fileOf(item);
    const extra = { caption, ...(replyMarkup && { reply_markup: replyMarkup }) };
    let msg;
    if (item.type === 'audio') msg = await ctx.replyWithAudio(file, { ...extra, ...audioMeta(item) });
    else if (item.type === 'video' && item.animation) msg = await ctx.replyWithAnimation(file, { ...extra, ...gifMeta(item) });
    else if (item.type === 'video') msg = await ctx.replyWithVideo(file, { ...extra, ...videoMeta(item) });
    else msg = await ctx.replyWithPhoto(file, extra);
    return [msg];
  }

  const sent = [];
  for (let i = 0; i < items.length; i += 10) {
    const chunk = items.slice(i, i + 10);
    // Telegram albums need 2-10 items: send a leftover single item on its own.
    if (chunk.length === 1) {
      sent.push(...(await sendMedia(ctx, chunk, { caption: i === 0 ? caption : undefined })));
      continue;
    }
    const group = chunk.map((item, idx) => ({
      type: item.type,
      media: fileOf(item),
      ...(i === 0 && idx === 0 && caption ? { caption } : {}),
      ...(item.type === 'video' ? videoMeta(item) : {}),
    }));
    const msgs = await ctx.replyWithMediaGroup(group);
    sent.push(...(Array.isArray(msgs) ? msgs : []));
  }
  return sent;
}

/** The file_id Telegram gave a sent message's media (the biggest size of a photo); null if none. */
export function sentFileId(msg) {
  if (!msg) return null;
  return msg.video?.file_id ?? msg.animation?.file_id ?? msg.audio?.file_id ?? msg.photo?.at(-1)?.file_id ?? msg.document?.file_id ?? null;
}

/** Title, artist, length and cover art shown in Telegram's music player. */
function audioMeta(item) {
  return {
    ...(item.title && { title: item.title.slice(0, 256) }),
    ...(item.performer && { performer: item.performer.slice(0, 256) }),
    ...(item.duration && { duration: item.duration }),
    // A file_id keeps the cover it was uploaded with.
    ...(item.thumbnail && !item.fileId && { thumbnail: new InputFile(item.thumbnail) }),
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
