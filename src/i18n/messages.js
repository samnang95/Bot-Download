/**
 * Every message the bot sends, in English (en) and Khmer (km).
 * {name} placeholders are filled in by t(). A key missing in km falls back to en.
 */
const PLATFORMS =
  'Facebook, TikTok, Instagram, X (Twitter), YouTube, Pinterest, Threads, LinkedIn, Snapchat, Tumblr, Vimeo, Dailymotion, Twitch, Kick, Rumble, Streamable, VK, 9GAG, Imgur, SoundCloud and Mixcloud';
const PLATFORMS_OR =
  'Facebook, TikTok, Instagram, X (Twitter), YouTube, Pinterest, Threads, LinkedIn, Snapchat, Tumblr, Vimeo, Dailymotion, Twitch, Kick, Rumble, Streamable, VK, 9GAG, Imgur, SoundCloud or Mixcloud';

export const en = {
  // errors
  'error.generic': 'Something went wrong. Please try again later.',
  'error.unsupportedUrl': `That link isn't supported. Send a link to a public ${PLATFORMS_OR} post.`,
  'error.redirectOtherSite': "That link redirects to a different site, so I can't use it.",
  'error.platformNotReady': `{platform} support is coming soon. For now I can save public ${PLATFORMS} posts.`,
  'error.noMedia':
    "I couldn't find a public video or photo there.\n\n" +
    '• The post may be private, deleted, or only visible after logging in.\n' +
    "• Tip: open the link in a private/incognito browser window. If you can't see it there, I can't either.",
  'error.facebookNoMedia':
    "I couldn't find a public video or photo in that post.\n\n" +
    '• Text-only posts have nothing to save.\n' +
    "• Private, friends-only and group posts need a login, so they can't be saved.\n\n" +
    "Tip: open the link in a private/incognito browser window. If you can't see the post there, I can't either.",
  'error.notFound':
    "That post doesn't exist for public visitors. It may be private (friends-only) or deleted. " +
    "Open the link in a private/incognito browser window: if you can't see it there, I can't either.",
  'error.shareLinkFailed': "I couldn't open that share link. The post may have been deleted, or it isn't public.",
  'error.private': "That content is private or needs a login, so I can't save it. Only public posts work.",
  'error.tooLarge': 'That video is too large to send through Telegram (limit {mb} MB).',
  'error.audioTooLong': 'That video is too long: even at low quality its MP3 would be over {mb} MB (Telegram\'s limit).',
  'error.timeout': 'The download took too long and was stopped. The video may be too long. Please try a shorter one.',
  'error.download': "I couldn't download that right now. Please try again in a few minutes.",
  'error.regionBlocked':
    "The site blocks this post for the country/network the bot runs in, so I can't download it. Other posts usually still work.",
  'error.live': "That's a live broadcast, which can't be saved while it's live. Try again after it ends.",
  'error.shuttingDown': 'The bot is restarting. Please send your link again in a minute.',
  'error.rateLimited': "You're sending links too fast. Please wait {seconds}s and try again.",
  'error.busy': "I'm still working on your previous link. Please wait for it to finish.",
  'error.instagramRateLimited': 'Instagram is limiting downloads from this bot right now. Please try again in a few minutes.',
  'error.youtubeBotCheck':
    "YouTube is asking this bot to sign in to prove it's not a bot, so I can't download right now. Please try again later.",
  'error.notAPost.instagram': 'That Instagram link is not a single post, reel or video. Send the link of one post (Share → Copy link).',
  'error.notAPost.tiktok': 'That TikTok link is not a single video or photo post. Send the link of one post (Share → Copy link).',
  'error.notAPost.x': 'That X link is not a single post. Send the link of one post (Share → Copy link).',
  'error.notAPost.pinterest': 'That Pinterest link is not a single pin. Send the link of one pin (Share → Copy link). Boards and profiles are not supported.',
  'error.textOnly': 'That post has only text: there is no photo or video to save.',
  'error.drm': 'That video is copy-protected (DRM), so it can\'t be saved.',
  'error.reddit.login': "Reddit only shows posts to logged-in visitors, so I can't save this one. (Bot owner: add Reddit cookies, see /cookies.)",
  'error.reddit.noMedia': "That Reddit post has no video, photo or GIF I can save. Text posts and links to other websites aren't supported.",
  'cookies.title': '🔐 Logins (used only when a download fails without one):',
  'cookies.missing': 'no cookies (add data/cookies/{file})',
  'cookies.expired': 'the login expired: export new cookies',
  'cookies.noSession': 'cookies found, but not logged in: log in on the site, then export again',
  'cookies.until': 'logged in (until {date})',
  'cookies.ok': 'logged in',
  'cookies.notAllowed': 'This command is only for the bot owner.',
  'cookies.help':
    'How to add a login:\n' +
    '1. In Chrome or Firefox, install the "Get cookies.txt LOCALLY" extension.\n' +
    '2. Log in to the site (a second account is safer: sites can block accounts used by bots).\n' +
    '3. On that site, open the extension and export the cookies of this site only.\n' +
    '4. Save the file in the bot folder as data/cookies/youtube.txt (or facebook.txt, x.txt, reddit.txt, instagram.txt).\n' +
    '5. Send /cookies to check. No restart needed.\n\n' +
    'Cookies work like passwords: never share these files.',
  'error.linkedin.noMedia': "That LinkedIn post has no video or photos I can save. Documents (PDF slides), articles and link previews aren't supported.",
  'error.snapchat.profile': 'That is a Snapchat profile link. Open the Story, Highlight or Spotlight you want, tap Share → Copy link, and send me that link.',
  'error.pinterest.external':
    "That pin only shows a video from another website, so Pinterest has no copy of it. Open the pin's source and send me that link instead.",
  'error.x.noMedia': "That post has no photo, video or GIF I can save. Live broadcasts, Spaces and link previews aren't supported.",
  'error.x.unavailable':
    "X doesn't show that post to logged-out visitors. It may be deleted, marked as sensitive (age-restricted), or from a protected account.",

  // links
  'link.invalid': "That doesn't look like a valid web link.",
  'link.unsupportedPlatform': `That site isn't supported. For now I can save public ${PLATFORMS} videos and photos.`,
  'link.unsupportedContent':
    'I recognized a {platform} link, but not this kind of page. Send a link to a single post, photo, album, reel or video.',
  'link.live': "{platform} LIVE broadcasts can't be saved. Send a link to a posted video instead.",
  'link.loginRequired': "{platform} stories and other login-only content can't be saved. Only public posts work.",
  'link.none': `Send me a link to a public ${PLATFORMS_OR} post (video, reel, photos or GIF).`,
  'link.tooMany': '(Only the first {max} links are processed per message.)',
  'link.sendAsText': 'Please send me a link as text.',

  // progress and captions
  'status.downloading': '⏳ Downloading from {platform}…',
  'status.downloadingAudio': '⏳ Making the MP3 from {platform}…',
  'status.queued': '🕒 Queued: other downloads are running. Yours will start shortly.',
  'caption.savedFrom': 'Saved from {platform}',
  'note.someOfItems': '{n} of {total} items',
  'note.someOfPhotos': '{n} of {total} photos',
  'note.reduced': 'smaller version (up to {height}p): the best quality was over {mb} MB',
  'note.audioReduced': 'MP3 at {kbps} kbps so the long audio fits in {mb} MB',

  'access.private': 'Sorry, this bot is private.',

  // /quality
  'quality.text':
    '🎬 Video quality: {current}p\n\n' +
    'Pick the highest quality you want. If a video is too large for Telegram (50 MB), ' +
    'I automatically send a smaller version (lower bitrate or resolution) and tell you.\n\n' +
    'Higher = sharper but bigger files.',
  'quality.saved': 'Video quality set to {value}p',
  'quality.unknown': 'Unknown option',

  // /language
  'language.text': '🌐 Language: English\n\nChoose the language I use for my messages.',
  'language.saved': 'Language set to English',

  // commands menu
  'cmd.start': 'Welcome message',
  'cmd.help': 'How to use this bot',
  'cmd.mp3': 'Get a YouTube video as MP3',
  'cmd.quality': 'Choose video quality',
  'mp3.usage': 'Send /mp3 followed by a YouTube link, for example:\n/mp3 https://youtu.be/…\n\nYou can also tap 🎵 MP3 under any YouTube video I send.',
  'mp3.onlyYouTube': 'MP3 works with YouTube links only (videos and Shorts).',
  'mp3.button': '🎵 MP3',
  'mp3.started': 'Making the MP3…',
  'cmd.language': 'Choose language (English / Khmer)',

  start:
    'Hi {name}! 👋\n\n' +
    `Send me a link to a public ${PLATFORMS_OR} post and I'll send the video or photos back to you.\n\n` +
    'Type /help for details. Change the language with /language.',
  help:
    'How to use: tap Share → Copy link on a public post, then paste the link here.\n\n' +
    'Facebook:\n' +
    '• Videos, reels and live replays (including fb.watch and share links).\n' +
    '• Photo posts (up to 30 photos), posts with photos and videos, public albums.\n\n' +
    'TikTok:\n' +
    '• Videos (including vm.tiktok.com / vt.tiktok.com short links).\n' +
    '• Photo slideshows (the photos).\n\n' +
    'Instagram:\n' +
    '• Reels and videos.\n' +
    '• Photo posts and carousels (up to 20 photos and videos, in order).\n' +
    "• Stories and highlights: only with the bot owner's login.\n\n" +
    'X (Twitter):\n' +
    '• Videos, GIFs and photos (full size), including t.co links.\n' +
    '• Sensitive (age-restricted) posts and protected accounts need a login.\n\n' +
    'YouTube:\n' +
    '• Videos and Shorts (including youtu.be links). The caption is the video title.\n' +
    '• MP3: send /mp3 + a YouTube link, or tap 🎵 MP3 under a YouTube video (up to 192 kbps, with title and cover).\n' +
    '• Age-restricted, private and members-only videos need a login.\n\n' +
    'Pinterest:\n' +
    '• Video pins and photo pins (original size), including pin.it links.\n' +
    '• Pins with several photos (up to 20). Boards and profiles are not supported.\n\n' +
    'Threads:\n' +
    '• Photos, videos and carousels (up to 20 items).\n\n' +
    'LinkedIn:\n' +
    '• Videos and photo posts. Logged-out visitors see only the first photos of big posts.\n\n' +
    'Snapchat:\n' +
    '• Spotlight videos and public Stories saved on a profile (Highlights).\n\n' +
    'Tumblr:\n' +
    '• Photos, GIFs and videos (reblogs included).\n\n' +
    'Reddit:\n' +
    "• Videos, photos, galleries and GIFs: only with the bot owner's login (Reddit hides posts from logged-out visitors).\n\n" +
    'Other video sites:\n' +
    '• Vimeo, Dailymotion, Rumble, Streamable and VK videos.\n' +
    '• Twitch and Kick: clips and past broadcasts (not live channels).\n' +
    '• 9GAG: videos, GIFs and photos.\n' +
    '• Copy-protected (DRM) videos cannot be saved.\n\n' +
    'Imgur:\n' +
    '• Photos, GIFs and videos, and albums (up to 20 items).\n\n' +
    'SoundCloud and Mixcloud:\n' +
    '• Tracks and mixes, sent as MP3 (with title and cover; long mixes at a lower bitrate).\n\n' +
    "The post's text is added as the caption.\n\n" +
    "What doesn't work:\n" +
    '• Private, friends-only and group posts, and stories (they need a login).\n' +
    '• LIVE broadcasts while they are live.\n' +
    "• Posts blocked in the bot's country.\n" +
    "• Videos over 50 MB even at 360p (Telegram's bot limit). Larger videos are sent as a smaller version.\n\n" +
    "Tip: if you can't see a post in a private/incognito browser window, I can't save it.\n\n" +
    'Please only save content you have the right to use.\n\n' +
    'Commands:\n/start - welcome message\n/help - this message\n/mp3 - YouTube video as MP3\n' +
    '/quality - choose video quality (1080p, 720p, 480p, 360p)\n/language - English or Khmer',
};

const PLATFORMS_KM =
  'Facebook, TikTok, Instagram, X (Twitter), YouTube, Pinterest, Threads, LinkedIn, Snapchat, Tumblr, Vimeo, Dailymotion, Twitch, Kick, Rumble, Streamable, VK, 9GAG, Imgur, SoundCloud និង Mixcloud';
const PLATFORMS_OR_KM =
  'Facebook, TikTok, Instagram, X (Twitter), YouTube, Pinterest, Threads, LinkedIn, Snapchat, Tumblr, Vimeo, Dailymotion, Twitch, Kick, Rumble, Streamable, VK, 9GAG, Imgur, SoundCloud ឬ Mixcloud';
const INCOGNITO_TIP_KM = 'គន្លឹះ៖ សូមបើកតំណនោះក្នុងផ្ទាំងកម្មវិធីរុករកឯកជន (incognito)។ បើអ្នកមើលមិនឃើញនៅទីនោះ ខ្ញុំក៏មើលមិនឃើញដែរ។';

export const km = {
  'error.generic': 'មានបញ្ហាអ្វីមួយកើតឡើង។ សូមព្យាយាមម្តងទៀតនៅពេលក្រោយ។',
  'error.unsupportedUrl': `មិនគាំទ្រតំណនេះទេ។ សូមផ្ញើតំណនៃប៉ុស្តិ៍សាធារណៈពី ${PLATFORMS_OR_KM}។`,
  'error.redirectOtherSite': 'តំណនេះបញ្ជូនទៅគេហទំព័រផ្សេង ដូច្នេះខ្ញុំមិនអាចប្រើវាបានទេ។',
  'error.platformNotReady': `ការគាំទ្រ {platform} នឹងមកដល់ឆាប់ៗនេះ។ ឥឡូវនេះ ខ្ញុំអាចរក្សាទុកប៉ុស្តិ៍សាធារណៈពី ${PLATFORMS_KM}។`,
  'error.noMedia':
    'ខ្ញុំរកមិនឃើញវីដេអូ ឬរូបភាពសាធារណៈនៅទីនោះទេ។\n\n' +
    '• ប៉ុស្តិ៍នោះប្រហែលជាឯកជន ត្រូវបានលុប ឬមើលឃើញតែក្រោយពេល login ប៉ុណ្ណោះ។\n' +
    `• ${INCOGNITO_TIP_KM}`,
  'error.facebookNoMedia':
    'ខ្ញុំរកមិនឃើញវីដេអូ ឬរូបភាពសាធារណៈក្នុងប៉ុស្តិ៍នោះទេ។\n\n' +
    '• ប៉ុស្តិ៍ដែលមានតែអក្សរ គ្មានអ្វីសម្រាប់រក្សាទុកទេ។\n' +
    '• ប៉ុស្តិ៍ឯកជន សម្រាប់តែមិត្តភក្តិ និងប៉ុស្តិ៍ក្នុងក្រុម ត្រូវការ login ដូច្នេះមិនអាចរក្សាទុកបានទេ។\n\n' +
    INCOGNITO_TIP_KM,
  'error.notFound': 'ប៉ុស្តិ៍នោះមិនមានសម្រាប់អ្នកទស្សនាសាធារណៈទេ។ វាប្រហែលជាឯកជន (សម្រាប់តែមិត្តភក្តិ) ឬត្រូវបានលុប។ ' +
    INCOGNITO_TIP_KM,
  'error.shareLinkFailed': 'ខ្ញុំមិនអាចបើកតំណចែករំលែកនោះបានទេ។ ប៉ុស្តិ៍នោះប្រហែលជាត្រូវបានលុប ឬមិនមែនជាសាធារណៈ។',
  'error.private': 'មាតិកានោះជាឯកជន ឬត្រូវការ login ដូច្នេះខ្ញុំមិនអាចរក្សាទុកបានទេ។ មានតែប៉ុស្តិ៍សាធារណៈទេដែលអាចទាញយកបាន។',
  'error.tooLarge': 'វីដេអូនោះធំពេកមិនអាចផ្ញើតាម Telegram បានទេ (កំណត់ត្រឹម {mb} MB)។',
  'error.audioTooLong': 'វីដេអូនោះវែងពេក៖ ទោះបីគុណភាពទាបក៏ដោយ MP3 របស់វានៅតែលើស {mb} MB (ដែនកំណត់របស់ Telegram)។',
  'error.timeout': 'ការទាញយកយូរពេក ហើយត្រូវបានបញ្ឈប់។ វីដេអូនោះប្រហែលជាវែងពេក។ សូមសាកល្បងវីដេអូខ្លីជាងនេះ។',
  'error.download': 'ខ្ញុំមិនអាចទាញយកវាបានទេនៅពេលនេះ។ សូមព្យាយាមម្តងទៀតក្នុងរយៈពេលប៉ុន្មាននាទីទៀត។',
  'error.regionBlocked':
    'គេហទំព័រនោះបិទប៉ុស្តិ៍នេះសម្រាប់ប្រទេស ឬបណ្តាញដែល bot កំពុងដំណើរការ ដូច្នេះខ្ញុំមិនអាចទាញយកបានទេ។ ប៉ុស្តិ៍ផ្សេងទៀតជាធម្មតានៅតែដំណើរការ។',
  'error.live': 'នោះជាការផ្សាយបន្តផ្ទាល់ (LIVE) ដែលមិនអាចរក្សាទុកបានពេលកំពុងផ្សាយទេ។ សូមព្យាយាមម្តងទៀតក្រោយពេលវាបញ្ចប់។',
  'error.shuttingDown': 'Bot កំពុងចាប់ផ្តើមឡើងវិញ។ សូមផ្ញើតំណរបស់អ្នកម្តងទៀតក្នុងរយៈពេលមួយនាទីទៀត។',
  'error.rateLimited': 'អ្នកកំពុងផ្ញើតំណលឿនពេក។ សូមរង់ចាំ {seconds} វិនាទី ហើយព្យាយាមម្តងទៀត។',
  'error.busy': 'ខ្ញុំនៅតែកំពុងដំណើរការតំណមុនរបស់អ្នក។ សូមរង់ចាំឲ្យវាបញ្ចប់សិន។',
  'error.instagramRateLimited': 'Instagram កំពុងកំណត់ការទាញយកពី bot នេះនៅពេលនេះ។ សូមព្យាយាមម្តងទៀតក្នុងរយៈពេលប៉ុន្មាននាទីទៀត។',
  'error.youtubeBotCheck': 'YouTube កំពុងសុំឲ្យ bot នេះ login ដើម្បីបញ្ជាក់ថាវាមិនមែនជា bot ដូច្នេះខ្ញុំមិនអាចទាញយកបាននៅពេលនេះទេ។ សូមព្យាយាមម្តងទៀតនៅពេលក្រោយ។',
  'error.notAPost.instagram':
    'តំណ Instagram នោះមិនមែនជាប៉ុស្តិ៍ reel ឬវីដេអូតែមួយទេ។ សូមផ្ញើតំណនៃប៉ុស្តិ៍មួយ (Share → Copy link)។',
  'error.notAPost.tiktok': 'តំណ TikTok នោះមិនមែនជាវីដេអូ ឬប៉ុស្តិ៍រូបភាពតែមួយទេ។ សូមផ្ញើតំណនៃប៉ុស្តិ៍មួយ (Share → Copy link)។',
  'error.notAPost.x': 'តំណ X នោះមិនមែនជាប៉ុស្តិ៍តែមួយទេ។ សូមផ្ញើតំណនៃប៉ុស្តិ៍មួយ (Share → Copy link)។',
  'error.notAPost.pinterest': 'តំណ Pinterest នោះមិនមែនជា pin តែមួយទេ។ សូមផ្ញើតំណនៃ pin មួយ (Share → Copy link)។ មិនគាំទ្រ board និង profile ទេ។',
  'error.textOnly': 'ប៉ុស្តិ៍នោះមានតែអត្ថបទ៖ គ្មានរូបភាព ឬវីដេអូដើម្បីរក្សាទុកទេ។',
  'error.drm': 'វីដេអូនោះត្រូវបានការពារ (DRM) ដូច្នេះមិនអាចរក្សាទុកបានទេ។',
  'error.reddit.login': 'Reddit បង្ហាញប៉ុស្តិ៍តែចំពោះអ្នកដែលបាន login ប៉ុណ្ណោះ ដូច្នេះខ្ញុំមិនអាចរក្សាទុកវាបានទេ។ (ម្ចាស់ bot៖ សូមបន្ថែម cookies Reddit មើល /cookies។)',
  'error.reddit.noMedia': 'ប៉ុស្តិ៍ Reddit នោះគ្មានវីដេអូ រូបភាព ឬ GIF ដែលខ្ញុំអាចរក្សាទុកបានទេ។ មិនគាំទ្រប៉ុស្តិ៍អត្ថបទ និងតំណទៅគេហទំព័រផ្សេងទេ។',
  'cookies.title': '🔐 Login (ប្រើតែពេលការទាញយកដោយគ្មាន login បរាជ័យ)៖',
  'cookies.missing': 'គ្មាន cookies (បន្ថែម data/cookies/{file})',
  'cookies.expired': 'login ផុតកំណត់ហើយ៖ សូម export cookies ថ្មី',
  'cookies.noSession': 'មាន cookies ប៉ុន្តែមិនបាន login៖ សូម login លើគេហទំព័រ រួច export ម្តងទៀត',
  'cookies.until': 'បាន login (រហូតដល់ {date})',
  'cookies.ok': 'បាន login',
  'cookies.notAllowed': 'ពាក្យបញ្ជានេះសម្រាប់តែម្ចាស់ bot ប៉ុណ្ណោះ។',
  'cookies.help':
    'របៀបបន្ថែម login៖\n' +
    '1. នៅក្នុង Chrome ឬ Firefox ដំឡើង extension "Get cookies.txt LOCALLY"។\n' +
    '2. Login ចូលគេហទំព័រ (គណនីទីពីរមានសុវត្ថិភាពជាង៖ គេហទំព័រអាចបិទគណនីដែល bot ប្រើ)។\n' +
    '3. នៅលើគេហទំព័រនោះ បើក extension ហើយ export cookies តែរបស់គេហទំព័រនេះប៉ុណ្ណោះ។\n' +
    '4. រក្សាទុកឯកសារក្នុង folder bot ជា data/cookies/youtube.txt (ឬ facebook.txt, x.txt, reddit.txt, instagram.txt)។\n' +
    '5. ផ្ញើ /cookies ដើម្បីពិនិត្យ។ មិនចាំបាច់ restart ទេ។\n\n' +
    'Cookies ដូចជាពាក្យសម្ងាត់៖ កុំចែករំលែកឯកសារទាំងនេះឲ្យនរណាម្នាក់។',
  'error.linkedin.noMedia': 'ប៉ុស្តិ៍ LinkedIn នោះគ្មានវីដេអូ ឬរូបភាពដែលខ្ញុំអាចរក្សាទុកបានទេ។ មិនគាំទ្រឯកសារ (ស្លាយ PDF) អត្ថបទ និងការមើលតំណជាមុនទេ។',
  'error.snapchat.profile': 'នោះជាតំណ profile Snapchat។ សូមបើក Story, Highlight ឬ Spotlight ដែលអ្នកចង់បាន ចុច Share → Copy link ហើយផ្ញើតំណនោះមកខ្ញុំ។',
  'error.pinterest.external':
    'pin នោះគ្រាន់តែបង្ហាញវីដេអូពីគេហទំព័រផ្សេង ដូច្នេះ Pinterest គ្មានច្បាប់ចម្លងរបស់វាទេ។ សូមបើកប្រភពរបស់ pin ហើយផ្ញើតំណនោះមកខ្ញុំជំនួសវិញ។',
  'error.x.noMedia': 'ប៉ុស្តិ៍នោះគ្មានរូបភាព វីដេអូ ឬ GIF ដែលខ្ញុំអាចរក្សាទុកបានទេ។ មិនគាំទ្រការផ្សាយបន្តផ្ទាល់ Spaces និងការមើលតំណជាមុនទេ។',
  'error.x.unavailable':
    'X មិនបង្ហាញប៉ុស្តិ៍នោះដល់អ្នកដែលមិនបាន login ទេ។ វាប្រហែលជាត្រូវបានលុប ត្រូវបានសម្គាល់ថាជាមាតិការសើប (កំណត់អាយុ) ឬមកពីគណនីដែលការពារ។',

  'link.invalid': 'នោះមើលទៅមិនដូចជាតំណគេហទំព័រត្រឹមត្រូវទេ។',
  'link.unsupportedPlatform': `មិនគាំទ្រគេហទំព័រនោះទេ។ ឥឡូវនេះ ខ្ញុំអាចរក្សាទុកវីដេអូ និងរូបភាពសាធារណៈពី ${PLATFORMS_KM}។`,
  'link.unsupportedContent':
    'ខ្ញុំស្គាល់ថាជាតំណ {platform} ប៉ុន្តែមិនស្គាល់ប្រភេទទំព័រនេះទេ។ សូមផ្ញើតំណនៃប៉ុស្តិ៍ រូបភាព អាល់ប៊ុម reel ឬវីដេអូតែមួយ។',
  'link.live': 'មិនអាចរក្សាទុកការផ្សាយបន្តផ្ទាល់ (LIVE) របស់ {platform} បានទេ។ សូមផ្ញើតំណនៃវីដេអូដែលបានបង្ហោះជំនួសវិញ។',
  'link.loginRequired': 'មិនអាចរក្សាទុក Story របស់ {platform} និងមាតិកាផ្សេងទៀតដែលត្រូវការ login បានទេ។ មានតែប៉ុស្តិ៍សាធារណៈទេដែលអាចទាញយកបាន។',
  'link.none': `សូមផ្ញើតំណនៃប៉ុស្តិ៍សាធារណៈពី ${PLATFORMS_OR_KM} មកខ្ញុំ (វីដេអូ reel រូបភាព ឬ GIF)។`,
  'link.tooMany': '(ខ្ញុំដំណើរការតែ {max} តំណដំបូងប៉ុណ្ណោះក្នុងមួយសារ។)',
  'link.sendAsText': 'សូមផ្ញើតំណមកខ្ញុំជាអក្សរ។',

  'status.downloading': '⏳ កំពុងទាញយកពី {platform}…',
  'status.downloadingAudio': '⏳ កំពុងបង្កើត MP3 ពី {platform}…',
  'status.queued': '🕒 កំពុងរង់ចាំ៖ មានការទាញយកផ្សេងទៀតកំពុងដំណើរការ។ របស់អ្នកនឹងចាប់ផ្តើមក្នុងពេលឆាប់ៗនេះ។',
  'caption.savedFrom': 'រក្សាទុកពី {platform}',
  'note.someOfItems': '{n} ក្នុងចំណោម {total} ធាតុ',
  'note.someOfPhotos': '{n} ក្នុងចំណោម {total} រូបភាព',
  'note.reduced': 'កំណែតូចជាង (រហូតដល់ {height}p)៖ គុណភាពល្អបំផុតលើសពី {mb} MB',
  'note.audioReduced': 'MP3 {kbps} kbps ដើម្បីឲ្យសំឡេងវែងនេះមិនលើស {mb} MB',

  'access.private': 'សូមអភ័យទោស bot នេះជាឯកជន។',

  'quality.text':
    '🎬 គុណភាពវីដេអូ៖ {current}p\n\n' +
    'សូមជ្រើសរើសគុណភាពខ្ពស់បំផុតដែលអ្នកចង់បាន។ បើវីដេអូធំពេកសម្រាប់ Telegram (50 MB) ' +
    'ខ្ញុំនឹងផ្ញើកំណែតូចជាង (bitrate ឬកម្រិតភាពទាបជាង) ដោយស្វ័យប្រវត្តិ ហើយប្រាប់អ្នក។\n\n' +
    'ខ្ពស់ជាង = ច្បាស់ជាង ប៉ុន្តែឯកសារធំជាង។',
  'quality.saved': 'បានកំណត់គុណភាពវីដេអូជា {value}p',
  'quality.unknown': 'ជម្រើសមិនស្គាល់',

  'language.text': '🌐 ភាសា៖ ខ្មែរ\n\nសូមជ្រើសរើសភាសាដែលខ្ញុំប្រើសម្រាប់សាររបស់ខ្ញុំ។',
  'language.saved': 'បានកំណត់ភាសាជាភាសាខ្មែរ',

  'cmd.start': 'សារស្វាគមន៍',
  'cmd.help': 'របៀបប្រើ bot នេះ',
  'cmd.mp3': 'ទាញយកវីដេអូ YouTube ជា MP3',
  'cmd.quality': 'ជ្រើសរើសគុណភាពវីដេអូ',
  'mp3.usage': 'សូមផ្ញើ /mp3 បន្តដោយតំណ YouTube ឧទាហរណ៍៖\n/mp3 https://youtu.be/…\n\nអ្នកក៏អាចចុច 🎵 MP3 នៅក្រោមវីដេអូ YouTube ដែលខ្ញុំផ្ញើបានដែរ។',
  'mp3.onlyYouTube': 'MP3 ដំណើរការតែជាមួយតំណ YouTube ប៉ុណ្ណោះ (វីដេអូ និង Shorts)។',
  'mp3.button': '🎵 MP3',
  'mp3.started': 'កំពុងបង្កើត MP3…',
  'cmd.language': 'ជ្រើសរើសភាសា (អង់គ្លេស / ខ្មែរ)',

  start:
    'សួស្តី {name}! 👋\n\n' +
    `សូមផ្ញើតំណនៃប៉ុស្តិ៍សាធារណៈពី ${PLATFORMS_OR_KM} មកខ្ញុំ ហើយខ្ញុំនឹងផ្ញើវីដេអូ ឬរូបភាពត្រឡប់មកអ្នកវិញ។\n\n` +
    'វាយ /help ដើម្បីមើលព័ត៌មានលម្អិត។ ប្តូរភាសាដោយប្រើ /language។',
  help:
    'របៀបប្រើ៖ ចុច Share → Copy link លើប៉ុស្តិ៍សាធារណៈ រួចបិទភ្ជាប់តំណនៅទីនេះ។\n\n' +
    'Facebook៖\n' +
    '• វីដេអូ reel និងការផ្សាយបន្តផ្ទាល់ដែលបានបញ្ចប់ (រួមទាំងតំណ fb.watch និងតំណចែករំលែក)។\n' +
    '• ប៉ុស្តិ៍រូបភាព (រហូតដល់ 30 រូប) ប៉ុស្តិ៍ដែលមានទាំងរូបភាព និងវីដេអូ អាល់ប៊ុមសាធារណៈ។\n\n' +
    'TikTok៖\n' +
    '• វីដេអូ (រួមទាំងតំណខ្លី vm.tiktok.com / vt.tiktok.com)។\n' +
    '• ស្លាយរូបភាព (រូបភាពទាំងនោះ)។\n\n' +
    'Instagram៖\n' +
    '• Reel និងវីដេអូ។\n' +
    '• ប៉ុស្តិ៍រូបភាព និង carousel (រហូតដល់ 20 រូបភាព និងវីដេអូ តាមលំដាប់)។\n' +
    '• Story និង highlight៖ តែជាមួយ login របស់ម្ចាស់ bot ប៉ុណ្ណោះ។\n\n' +
    'X (Twitter)៖\n' +
    '• វីដេអូ GIF និងរូបភាព (ទំហំពេញ) រួមទាំងតំណ t.co។\n' +
    '• ប៉ុស្តិ៍រសើប (កំណត់អាយុ) និងគណនីដែលការពារ ត្រូវការ login។\n\n' +
    'YouTube៖\n' +
    '• វីដេអូ និង Shorts (រួមទាំងតំណ youtu.be)។ ចំណងជើងគឺជាឈ្មោះវីដេអូ។\n' +
    '• MP3៖ ផ្ញើ /mp3 + តំណ YouTube ឬចុច 🎵 MP3 នៅក្រោមវីដេអូ YouTube (រហូតដល់ 192 kbps មានចំណងជើង និងរូបគម្រប)។\n' +
    '• វីដេអូកំណត់អាយុ វីដេអូឯកជន និងវីដេអូសម្រាប់តែសមាជិក ត្រូវការ login។\n\n' +
    'Pinterest៖\n' +
    '• pin វីដេអូ និង pin រូបភាព (ទំហំដើម) រួមទាំងតំណ pin.it។\n' +
    '• pin ដែលមានរូបភាពច្រើន (រហូតដល់ 20 រូប)។ មិនគាំទ្រ board និង profile ទេ។\n\n' +
    'Threads៖\n' +
    '• រូបភាព វីដេអូ និង carousel (រហូតដល់ 20)។\n\n' +
    'LinkedIn៖\n' +
    '• វីដេអូ និងប៉ុស្តិ៍រូបភាព។ អ្នកមិនបាន login ឃើញតែរូបភាពដំបូងៗនៃប៉ុស្តិ៍ធំៗប៉ុណ្ណោះ។\n\n' +
    'Snapchat៖\n' +
    '• វីដេអូ Spotlight និង Story សាធារណៈដែលរក្សាទុកលើ profile (Highlight)។\n\n' +
    'Tumblr៖\n' +
    '• រូបភាព GIF និងវីដេអូ (រួមទាំង reblog)។\n\n' +
    'Reddit៖\n' +
    '• វីដេអូ រូបភាព gallery និង GIF៖ តែជាមួយ login របស់ម្ចាស់ bot ប៉ុណ្ណោះ (Reddit លាក់ប៉ុស្តិ៍ពីអ្នកមិនបាន login)។\n\n' +
    'គេហទំព័រវីដេអូផ្សេងទៀត៖\n' +
    '• វីដេអូពី Vimeo, Dailymotion, Rumble, Streamable និង VK។\n' +
    '• Twitch និង Kick៖ clip និងការផ្សាយដែលបានបញ្ចប់ (មិនមែនឆានែលកំពុងផ្សាយផ្ទាល់ទេ)។\n' +
    '• 9GAG៖ វីដេអូ GIF និងរូបភាព។\n' +
    '• វីដេអូដែលត្រូវបានការពារ (DRM) មិនអាចរក្សាទុកបានទេ។\n\n' +
    'Imgur៖\n' +
    '• រូបភាព GIF វីដេអូ និងអាល់ប៊ុម (រហូតដល់ 20)។\n\n' +
    'SoundCloud និង Mixcloud៖\n' +
    '• បទចម្រៀង និង mix ផ្ញើជា MP3 (មានចំណងជើង និងរូបគម្រប; mix វែងៗប្រើ bitrate ទាបជាង)។\n\n' +
    'អត្ថបទរបស់ប៉ុស្តិ៍ត្រូវបានបន្ថែមជាចំណងជើង។\n\n' +
    'អ្វីដែលមិនដំណើរការ៖\n' +
    '• ប៉ុស្តិ៍ឯកជន សម្រាប់តែមិត្តភក្តិ ប៉ុស្តិ៍ក្នុងក្រុម និង Story (ត្រូវការ login)។\n' +
    '• ការផ្សាយបន្តផ្ទាល់ (LIVE) ខណៈពេលកំពុងផ្សាយ។\n' +
    '• ប៉ុស្តិ៍ដែលត្រូវបានបិទក្នុងប្រទេសរបស់ bot។\n' +
    '• វីដេអូលើសពី 50 MB សូម្បីតែនៅ 360p (ដែនកំណត់ bot របស់ Telegram)។ វីដេអូធំជាងនេះត្រូវបានផ្ញើជាកំណែតូចជាង។\n\n' +
    'គន្លឹះ៖ បើអ្នកមើលមិនឃើញប៉ុស្តិ៍ក្នុងផ្ទាំងកម្មវិធីរុករកឯកជន (incognito) ខ្ញុំក៏មិនអាចរក្សាទុកវាបានដែរ។\n\n' +
    'សូមរក្សាទុកតែមាតិកាដែលអ្នកមានសិទ្ធិប្រើប៉ុណ្ណោះ។\n\n' +
    'ពាក្យបញ្ជា៖\n/start - សារស្វាគមន៍\n/help - សារនេះ\n/mp3 - វីដេអូ YouTube ជា MP3\n' +
    '/quality - ជ្រើសរើសគុណភាពវីដេអូ (1080p, 720p, 480p, 360p)\n/language - ភាសាអង់គ្លេស ឬខ្មែរ',
};
