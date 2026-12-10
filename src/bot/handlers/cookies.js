import { t } from '../../i18n/index.js';

const NAMES = { facebook: 'Facebook', x: 'X (Twitter)', reddit: 'Reddit', youtube: 'YouTube', instagram: 'Instagram' };

/** "2027-03-01" in UTC: enough to know when to export new cookies. */
const day = (d) => d.toISOString().slice(0, 10);

function line(lang, s) {
  const name = NAMES[s.platform] ?? s.platform;
  if (!s.present) return `⚪ ${name}: ${t(lang, 'cookies.missing', { file: `${s.platform}.txt` })}`;
  if (s.expired) return `🔴 ${name}: ${t(lang, 'cookies.expired')}`;
  if (!s.loggedIn) return `🟠 ${name}: ${t(lang, 'cookies.noSession')}`;
  return `🟢 ${name}: ${s.expiresAt ? t(lang, 'cookies.until', { date: day(s.expiresAt) }) : t(lang, 'cookies.ok')}`;
}

/** /cookies: which logins the bot has (never the cookie values). Only for LOGIN_USER_IDS. */
export function createCookiesCommand({ cookieStore }) {
  return async (ctx) => {
    if (!cookieStore?.canUse(ctx.from?.id)) return ctx.reply(t(ctx.lang, 'cookies.notAllowed'));
    const rows = await cookieStore.status();
    return ctx.reply([t(ctx.lang, 'cookies.title'), ...rows.map((s) => line(ctx.lang, s)), '', t(ctx.lang, 'cookies.help')].join('\n'), {
      link_preview_options: { is_disabled: true },
    });
  };
}
