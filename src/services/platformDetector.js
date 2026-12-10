import { hostMatches, normalizeUrl } from '../utils/url.js';

/**
 * Platform rules. Each platform lists its domains and the URL shapes we accept.
 * A rule's `kind` describes the content; `short: true` means the link must be
 * resolved (redirect-followed) later to find the real post.
 * Rules that set `unsupported` are recognized but rejected with a reason.
 */
export const PLATFORMS = [
  {
    id: 'instagram',
    name: 'Instagram',
    domains: ['instagram.com', 'instagr.am'],
    // Order matters: first match wins. Specific prefixes (share, stories) go
    // before the optional-username rules, which would otherwise treat "share" as a username.
    rules: [
      { kind: 'share', short: true, re: /^\/share\/(?:p\/|reel\/)?([\w-]+)\/?$/ },
      // Stories and highlights need a login: the provider says so when there is none.
      { kind: 'highlight', re: /^\/stories\/highlights\/(\d{5,25})\/?$/ },
      { kind: 'story', re: /^\/stories\/[\w.]{1,30}\/(\d{5,25})\/?$/ },
      { kind: 'stories', re: /^\/stories\/([\w.]{1,30})\/?$/ },
      // /s/… is a shared highlight: its real address is only shown to logged-in visitors.
      { unsupported: 'login_required', re: /^\/(?:stories|s)\// },
      { kind: 'post', re: /^\/(?:[\w.]+\/)?p\/([\w-]+)\/?$/ },
      { kind: 'reel', re: /^\/(?:[\w.]+\/)?reels?\/([\w-]+)\/?$/ },
      { kind: 'video', re: /^\/(?:[\w.]+\/)?tv\/([\w-]+)\/?$/ },
    ],
  },
  {
    id: 'facebook',
    name: 'Facebook',
    domains: ['facebook.com', 'fb.com', 'fb.watch'],
    rules: [
      { host: 'fb.watch', kind: 'video', short: true, re: /^\/([\w-]+)\/?$/ },
      { kind: 'share', short: true, re: /^\/share\/(?:[prv]\/)?([\w-]+)\/?$/ },
      { kind: 'reel', re: /^\/reel\/(\d+)\/?$/ },
      { kind: 'video', re: /^\/watch(?:\/live)?\/?$/, param: 'v' },
      { kind: 'video', re: /^\/[\w.-]+\/videos\/(?:[\w.-]+\/)?(\d+)\/?$/ },
      // Post IDs: pfbid…, numeric, or "postId:storyId" from share redirects.
      { kind: 'post', re: /^\/[\w.-]+\/posts\/([\w:-]+)\/?$/ },
      { kind: 'post', re: /^\/groups\/[\w.-]+\/(?:posts|permalink)\/(\d+)\/?$/ },
      { kind: 'photo', re: /^\/photo(?:\.php)?\/?$/, param: 'fbid' },
      // Public photo album: /media/set/?set=a.123...
      { kind: 'album', re: /^\/media\/set\/?$/, param: 'set' },
      // /{page}/photos/a.{album}/{photoId}/ (also pcb./pb. prefixes)
      { kind: 'photo', re: /^\/[\w.-]+\/photos\/(?:[\w.-]+\/)?(\d+)\/?$/ },
      { kind: 'post', re: /^\/permalink\.php$/, param: 'story_fbid' },
      { kind: 'post', re: /^\/story\.php$/, param: 'story_fbid' },
      { unsupported: 'login_required', re: /^\/stories\// },
    ],
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    domains: ['tiktok.com'],
    rules: [
      { host: 'vm.tiktok.com', kind: 'share', short: true, re: /^\/([\w-]+)\/?$/ },
      { host: 'vt.tiktok.com', kind: 'share', short: true, re: /^\/([\w-]+)\/?$/ },
      { kind: 'share', short: true, re: /^\/t\/([\w-]+)\/?$/ },
      // "@" may be empty: tiktok.com/@/video/123 is valid.
      { kind: 'video', re: /^\/@[\w.-]*\/video\/(\d+)\/?$/ },
      { kind: 'photo', re: /^\/@[\w.-]*\/photo\/(\d+)\/?$/ },
      { kind: 'video', re: /^\/share\/video\/(\d+)\/?$/ },
      { kind: 'video', re: /^\/embed(?:\/v2)?\/(\d+)\/?$/ },
      { kind: 'video', re: /^\/v\/(\d+)(?:\.html)?\/?$/ }, // old mobile links
      { unsupported: 'live', re: /^\/@[\w.-]+\/live\/?$/ },
    ],
  },
  {
    id: 'x',
    name: 'X (Twitter)',
    domains: ['x.com', 'twitter.com', 't.co'],
    rules: [
      { host: 't.co', kind: 'share', short: true, re: /^\/(\w+)\/?$/ },
      // /{user}/status/{id}, /i/status/{id}, /i/web/status/{id}, optionally ending in /photo/1 or /video/1
      { kind: 'post', re: /^\/(?:i\/web|i|\w{1,50})\/status(?:es)?\/(\d+)(?:\/(?:photo|video)\/\d)?\/?$/ },
      { unsupported: 'live', re: /^\/i\/(?:broadcasts|spaces)\// },
    ],
  },
  {
    id: 'youtube',
    name: 'YouTube',
    domains: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'],
    rules: [
      { host: 'youtu.be', kind: 'video', re: /^\/([\w-]{11})\/?$/ },
      { kind: 'video', re: /^\/watch\/?$/, param: 'v', idRe: /^[\w-]{11}$/ },
      { kind: 'short', re: /^\/shorts\/([\w-]{11})\/?$/ },
      // /live/{id} is a stream (or its replay): live ones are refused when downloading
      { kind: 'video', re: /^\/(?:live|embed|v|e)\/([\w-]{11})\/?$/ },
    ],
  },
  {
    id: 'pinterest',
    name: 'Pinterest',
    domains: [
      'pinterest.com', 'pin.it', 'pinterest.co.uk', 'pinterest.ca', 'pinterest.com.au', 'pinterest.co.nz', 'pinterest.ie',
      'pinterest.fr', 'pinterest.de', 'pinterest.at', 'pinterest.ch', 'pinterest.it', 'pinterest.es', 'pinterest.pt',
      'pinterest.nl', 'pinterest.dk', 'pinterest.se', 'pinterest.jp', 'pinterest.kr', 'pinterest.co.kr', 'pinterest.ph',
      'pinterest.com.mx', 'pinterest.cl', 'pinterest.co.in', 'pinterest.in', 'pinterest.id', 'pinterest.vn', 'pinterest.com.vn',
    ],
    rules: [
      { host: 'pin.it', kind: 'share', short: true, re: /^\/([\w-]+)\/?$/ },
      // pin.it redirects through api.pinterest.com/url_shortener/{code}/redirect/
      { host: 'api.pinterest.com', kind: 'share', short: true, re: /^\/url_shortener\/([\w-]+)\/redirect\/?$/ },
      // /pin/{id}/, /pin/{title-slug}--{id}/, and /pin/{id}/sent/ (shared from the app)
      { kind: 'pin', re: /^\/pin\/(?:[\w-]*--)?(\d{5,25})(?:\/sent)?\/?$/ },
    ],
  },
  {
    id: 'threads',
    name: 'Threads',
    domains: ['threads.com', 'threads.net'],
    rules: [
      // /@user/post/{code} (also .../media), and the short /t/{code}
      { kind: 'post', re: /^\/@[\w.]{1,40}\/post\/([\w-]{5,20})(?:\/media)?\/?$/ },
      { kind: 'post', re: /^\/t\/([\w-]{5,20})\/?$/ },
    ],
  },
  {
    id: 'tumblr',
    name: 'Tumblr',
    domains: ['tumblr.com', 'tmblr.co'],
    rules: [
      { host: 'tmblr.co', kind: 'share', short: true, re: /^\/([\w-]+)\/?$/ },
      // {blog}.tumblr.com/post/{id}/{slug}
      { kind: 'post', re: /^\/post\/(\d{6,20})(?:\/[^/]*)?\/?$/ },
      // www.tumblr.com/{blog}/{id}/{slug} (the blog's name is read from the URL by the provider)
      { kind: 'post', re: /^\/[\w-]{1,64}\/(\d{6,20})(?:\/[^/]*)?\/?$/ },
    ],
  },
  {
    id: 'snapchat',
    name: 'Snapchat',
    domains: ['snapchat.com'],
    rules: [
      { host: 't.snapchat.com', kind: 'share', short: true, re: /^\/([\w-]+)\/?$/ },
      { kind: 'share', short: true, re: /^\/t\/([\w-]+)\/?$/ },
      { kind: 'spotlight', re: /^\/(?:@[\w.-]{1,40}\/)?spotlight\/([\w-]{10,200})\/?$/ },
      // A public Story saved on the profile (highlight)
      { kind: 'highlight', re: /^\/@[\w.-]{1,40}\/highlight\/([\w-]{10,64})(?:\/embed)?\/?$/ },
      { kind: 'profile', re: /^\/(?:add\/|@)([\w.-]{1,40})\/?$/ },
    ],
  },
  {
    id: 'reddit',
    name: 'Reddit',
    domains: ['reddit.com', 'redd.it'],
    rules: [
      // A direct image link (public, no login needed).
      { host: 'i.redd.it', kind: 'image', re: /^\/([\w-]{5,40}\.(?:jpe?g|png|gif|webp))$/ },
      { host: 'v.redd.it', kind: 'share', short: true, re: /^\/(\w{5,20})\/?$/ },
      { host: 'redd.it', kind: 'post', re: /^\/(\w{4,12})\/?$/ },
      // Share links: /r/{sub}/s/{code}
      { kind: 'share', short: true, re: /^\/(?:r|u|user)\/[\w-]{1,30}\/s\/(\w{5,20})\/?$/ },
      // /r/{sub}/comments/{id}/{slug}/ (also a comment's link), /comments/{id}, /user/{name}/comments/{id}
      { kind: 'post', re: /^\/(?:(?:r|u|user)\/[\w-]{1,30}\/)?comments\/(\w{4,12})(?:\/[^?#]*)?$/ },
    ],
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    domains: ['linkedin.com', 'lnkd.in'],
    rules: [
      { host: 'lnkd.in', kind: 'share', short: true, re: /^\/([\w-]+)\/?$/ },
      // Slug contains the post's first words (percent-encoded for non-ASCII); anchor on the stable numeric id.
      { kind: 'post', re: /^\/posts\/[^/]*?(?:activity|ugcPost|share)-(\d+)[^/]*\/?$/ },
      { kind: 'post', re: /^\/(?:embed\/)?feed\/update\/(urn:li:(?:activity|share|ugcPost):\d+)\/?$/ },
      { kind: 'video', re: /^\/events\/[\w-]+\/?$/, unsupported: 'unsupported_content' },
    ],
  },
  {
    id: 'vimeo',
    name: 'Vimeo',
    domains: ['vimeo.com'],
    rules: [
      { host: 'player.vimeo.com', kind: 'video', re: /^\/video\/(\d{5,12})\/?$/ },
      // /{id}, and /{id}/{hash} for unlisted videos (the provider reads the hash from the URL)
      { kind: 'video', re: /^\/(\d{5,12})(?:\/[\da-f]{6,20})?\/?$/ },
      { kind: 'video', re: /^\/(?:channels\/[\w-]{1,60}|groups\/[\w-]{1,60}\/videos|showcase\/\d{1,12}\/video|album\/\d{1,12}\/video)\/(\d{5,12})\/?$/ },
    ],
  },
  {
    id: 'dailymotion',
    name: 'Dailymotion',
    domains: ['dailymotion.com', 'dai.ly'],
    rules: [
      { host: 'dai.ly', kind: 'video', re: /^\/([a-z0-9]{5,12})\/?$/i },
      { kind: 'video', re: /^\/(?:embed\/)?video\/([a-z0-9]{5,12})\/?$/i },
    ],
  },
  {
    id: 'twitch',
    name: 'Twitch',
    domains: ['twitch.tv'],
    rules: [
      { host: 'clips.twitch.tv', kind: 'clip', re: /^\/([\w-]{5,100})\/?$/ },
      { kind: 'clip', re: /^\/\w{1,30}\/clip\/([\w-]{5,100})\/?$/ },
      { kind: 'vod', re: /^\/videos\/(\d{5,15})\/?$/ },
      // A channel's page is its live stream.
      { unsupported: 'live', re: /^\/\w{1,30}\/?$/ },
    ],
  },
  {
    id: 'kick',
    name: 'Kick',
    domains: ['kick.com'],
    rules: [
      { kind: 'clip', re: /^\/[\w-]{1,30}\/clips\/(clip_\w{10,40})\/?$/ },
      { kind: 'clip', re: /^\/[\w-]{1,30}\/?$/, param: 'clip', idRe: /^clip_\w{10,40}$/ },
      { kind: 'vod', re: /^\/[\w-]{1,30}\/videos\/([\da-f-]{36})\/?$/ },
      { unsupported: 'live', re: /^\/[\w-]{1,30}\/?$/ },
    ],
  },
  {
    id: 'rumble',
    name: 'Rumble',
    domains: ['rumble.com'],
    rules: [
      { kind: 'embed', re: /^\/embed\/(v\w{3,10})\/?$/ },
      // The page name is the id: /v{id}-{title}.html
      { kind: 'video', re: /^\/(v\w{3,10}-[\w.-]{0,200}\.html)$/ },
    ],
  },
  {
    id: 'streamable',
    name: 'Streamable',
    domains: ['streamable.com'],
    rules: [{ kind: 'video', re: /^\/(?:[eo]\/)?(\w{4,12})\/?$/ }],
  },
  {
    id: 'vk',
    name: 'VK',
    domains: ['vk.com', 'vk.ru', 'vkvideo.ru'],
    rules: [{ kind: 'video', re: /^\/(?:video|clip)(-?\d{1,12}_\d{1,12})\/?$/ }],
  },
  {
    id: '9gag',
    name: '9GAG',
    domains: ['9gag.com'],
    rules: [{ kind: 'post', re: /^\/gag\/(\w{5,10})\/?$/ }],
  },
  {
    id: 'soundcloud',
    name: 'SoundCloud',
    domains: ['soundcloud.com'],
    rules: [
      { host: 'on.soundcloud.com', kind: 'share', short: true, re: /^\/(\w{4,30})\/?$/ },
      // Playlists, profiles' lists and pages that are not one track
      { unsupported: 'unsupported_content', re: /^\/(?:discover|search|charts|stations|you)(?:\/|$)/ },
      { unsupported: 'unsupported_content', re: /^\/[\w-]+\/(?:sets|likes|tracks|albums|reposts|followers|following|popular-tracks|comments|spotlight)(?:\/|$)/ },
      // /{user}/{track}, and /{user}/{track}/s-{token} for private links
      { kind: 'track', re: /^\/([\w-]{1,60}\/[\w-]{1,200}(?:\/s-\w{5,20})?)\/?$/ },
    ],
  },
  {
    id: 'mixcloud',
    name: 'Mixcloud',
    domains: ['mixcloud.com'],
    rules: [
      { unsupported: 'unsupported_content', re: /^\/(?:discover|live|upload|search|select|categories)(?:\/|$)/ },
      { unsupported: 'unsupported_content', re: /^\/[\w.-]+\/(?:uploads|favorites|listens|playlists|stream|followers|following|reposts|hosts)\/?$/ },
      { kind: 'mix', re: /^\/([\w.-]{1,60}\/[\w.%-]{1,200})\/?$/ },
    ],
  },
  {
    id: 'imgur',
    name: 'Imgur',
    domains: ['imgur.com'],
    rules: [
      // A direct file (also thumbnails: one size letter after the id); its page tells what it is.
      { host: 'i.imgur.com', kind: 'image', re: /^\/(\w{7}|\w{5})[sbtmlhr]?(?:_d)?\.(?:jpe?g|png|gif|gifv|mp4|webp)$/ },
      // /a/{id} and /a/{title-words}-{id}
      { kind: 'album', re: /^\/a\/(?:[\w-]*-)?(\w{5,8})\/?$/ },
      { kind: 'gallery', re: /^\/(?:gallery|t\/[\w-]{1,60})\/(?:[\w-]*-)?(\w{5,8})\/?$/ },
      { kind: 'image', re: /^\/(\w{5,8})\/?$/ },
    ],
  },
];

/** Hosts we treat as the canonical form of the platform's own domain. */
const STRIP_SUBDOMAINS = /^(?:www|m|mobile|web|mbasic|touch|business)\./;

/**
 * Detect the platform and content type of a URL.
 *
 * Returns one of:
 *   { ok: true,  platform, platformName, kind, id, short, url }      // url is a normalized string
 *   { ok: false, reason: 'invalid_url' | 'unsupported_platform' | 'unsupported_content' | 'login_required', platform? }
 */
export function detectPlatform(input) {
  const url = normalizeUrl(input);
  if (!url) return { ok: false, reason: 'invalid_url' };

  const platform = PLATFORMS.find((p) => p.domains.some((d) => hostMatches(url.hostname, d)));
  if (!platform) return { ok: false, reason: 'unsupported_platform' };

  // m.facebook.com -> facebook.com etc. (keeps meaningful hosts like vm.tiktok.com)
  const host = url.hostname.replace(STRIP_SUBDOMAINS, '');
  // Match against the raw (percent-encoded) path so non-ASCII slugs stay matchable;
  // only decode %3A so LinkedIn URNs like urn%3Ali%3Aactivity%3A123 match.
  const path = url.pathname.replace(/%3A/gi, ':');

  for (const rule of platform.rules) {
    if (rule.host && rule.host !== host) continue;
    const m = rule.re.exec(path);
    if (!m) continue;

    if (rule.unsupported) {
      return { ok: false, reason: rule.unsupported, platform: platform.id, platformName: platform.name };
    }

    const id = rule.param ? url.searchParams.get(rule.param) : m[1];
    if (!id) continue; // e.g. /watch without ?v=
    if (rule.idRe && !rule.idRe.test(id)) continue;

    return {
      ok: true,
      platform: platform.id,
      platformName: platform.name,
      kind: rule.kind,
      id,
      short: Boolean(rule.short),
      url: url.toString(),
    };
  }

  return { ok: false, reason: 'unsupported_content', platform: platform.id, platformName: platform.name };
}
