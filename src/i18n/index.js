import { en, km } from './messages.js';

export const LANGUAGES = ['en', 'km'];
export const LANGUAGE_NAMES = { en: 'English', km: 'ខ្មែរ' };
const MESSAGES = { en, km };

/**
 * Translate a message key. {placeholders} are filled from params.
 * Falls back to English, then to the key itself (so a plain sentence used as a key still shows).
 */
export function t(lang, key, params = {}) {
  const template = MESSAGES[lang]?.[key] ?? en[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (match, name) => (params[name] !== undefined ? String(params[name]) : match));
}

/**
 * The user's language: their saved choice (/language), else their Telegram app language
 * (Khmer apps report "km"), else English.
 */
export function languageFor(ctx, prefs) {
  const saved = ctx.from?.id !== undefined ? prefs?.get(ctx.from.id)?.lang : undefined;
  if (LANGUAGES.includes(saved)) return saved;
  return ctx.from?.language_code?.toLowerCase().startsWith('km') ? 'km' : 'en';
}

/** A caption note: a message key plus its values, translated when the caption is built. */
export const note = (key, params = {}) => ({ key, params });

/**
 * Add a note to a list of media items. items.notes keeps the notes (translated later);
 * items.note keeps the English text, for logs and tests.
 */
export function addNote(items, n) {
  if (!n) return items;
  items.notes = [...(items.notes ?? []), n];
  items.note = items.notes.map((x) => t('en', x.key, x.params)).join('; ');
  return items;
}

/** Copy the notes of several item lists onto one. */
export function mergeNotes(target, ...sources) {
  for (const s of sources) for (const n of s?.notes ?? []) addNote(target, n);
  return target;
}
