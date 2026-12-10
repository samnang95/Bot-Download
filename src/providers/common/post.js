import path from 'node:path';
import { NoMediaError } from '../../errors/index.js';
import { addNote, note } from '../../i18n/index.js';

/**
 * Put a post's media back together in the post's order.
 *
 * slots: the post's items in order, from the post data:
 *   [{ type: 'video' | 'photo', key, url?, animation? }]
 *   key: the item's ID; yt-dlp names each video file after it ("<key>.mp4").
 * videos: video items yt-dlp downloaded (it skips photos).
 * downloadError: the yt-dlp error, if the video download failed.
 * fetchPhotos(photoSlots): downloads the photos, returns items with the slot's key.
 * keepUnmatched: also send downloaded videos that match no slot (when IDs may differ).
 *
 * Partial results are sent with an "N of M items" note rather than failing the post.
 */
export async function assemblePost({ slots, videos = [], downloadError = null, fetchPhotos, keepUnmatched = true }) {
  const photoSlots = slots.filter((s) => s.type === 'photo' && s.url);
  // Only videos in the post and the video download failed: report that error (too large, timeout...).
  if (downloadError && photoSlots.length === 0) throw downloadError;

  let photos = [];
  if (photoSlots.length) {
    try {
      photos = await fetchPhotos(photoSlots);
    } catch (err) {
      if (videos.length === 0) throw err; // nothing to send at all
      // keep the videos; the note tells the user something is missing
    }
  }

  const videoSlotCount = slots.filter((s) => s.type === 'video').length;
  const used = new Set();
  const items = [];
  for (const slot of slots) {
    const item =
      slot.type === 'video' ? videoFor(slot, videos, videoSlotCount) : photos.find((p) => p.key === slot.key);
    if (item && !used.has(item)) {
      used.add(item);
      items.push(slot.animation ? { ...item, animation: true } : item);
    }
  }
  if (keepUnmatched) for (const v of videos) if (!used.has(v)) items.push(v);

  if (items.length === 0) throw downloadError ?? new NoMediaError();
  const out = items.map(({ key, ...item }) => item);
  if (items.length < slots.length) addNote(out, note('note.someOfItems', { n: items.length, total: slots.length }));
  return out;
}

/** The downloaded file for a video slot: named after its key, or the only video of a one-video post. */
function videoFor(slot, videos, videoSlotCount) {
  const byKey = slot.key && videos.find((v) => path.basename(v.path).startsWith(`${slot.key}.`));
  if (byKey) return byKey;
  return videoSlotCount === 1 && videos.length === 1 ? videos[0] : null;
}

/** Add the post text and the "smaller version" note (a note() object) to a list of items. */
export function finishItems(items, { text, reducedNote: reduced } = {}) {
  if (typeof text === 'string' && text.trim()) items.text = text.trim();
  return addNote(items, reduced);
}
