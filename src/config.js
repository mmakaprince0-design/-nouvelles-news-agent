export const CATEGORIES = ['Politics', 'Business', 'Sports', 'Entertainment', 'Lifestyle'];

// Default sources. These are the usual WordPress feed addresses of major Nigerian outlets.
// A feed that fails or has moved is skipped and reported in the daily Telegram summary.
// Override the whole list with the FEEDS_JSON environment variable, e.g.
// FEEDS_JSON=[{"name":"Punch","url":"https://punchng.com/feed/"}]
export const DEFAULT_FEEDS = [
  { name: 'Punch', url: 'https://punchng.com/feed/' },
  { name: 'Vanguard', url: 'https://www.vanguardngr.com/feed/' },
  { name: 'Premium Times', url: 'https://www.premiumtimesng.com/feed' },
  { name: 'Channels TV', url: 'https://www.channelstv.com/feed/' },
  { name: 'TheCable', url: 'https://www.thecable.ng/feed' },
  { name: 'Daily Post', url: 'https://dailypost.ng/feed/' },
];

// Maps draft fields -> column names in YOUR articles table.
// Remove a key (or set it to null) if your table has no such column.
// Override with ARTICLE_COLUMNS='{"title":"title","summary":"excerpt",...}'
export const DEFAULT_ARTICLE_COLUMNS = {
  title: 'title',
  slug: 'slug',
  category: 'category',
  summary: 'excerpt',
  content: 'content',
  author: 'author',
  source_url: 'source_url',
  published_at: 'published_at',
};

function parseJson(name, value, fallback) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    throw new Error(`${name} is not valid JSON`);
  }
}

const int = (v, d) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : d;
};

/**
 * mode = 'collect' and 'trends' need the Claude key; mode = 'review' does not.
 */
export function loadConfig(env = process.env, mode = 'collect') {
  const required = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'];
  if (mode === 'collect' || mode === 'trends') required.push('ANTHROPIC_API_KEY');
  const missing = required.filter((k) => !env[k]);
  if (missing.length) {
    throw new Error(`Missing environment variable(s): ${missing.join(', ')}`);
  }

  return {
    supabaseUrl: env.SUPABASE_URL.replace(/\/+$/, ''),
    supabaseKey: env.SUPABASE_SERVICE_ROLE_KEY,
    anthropicKey: env.ANTHROPIC_API_KEY,
    model: env.CLAUDE_MODEL || 'claude-haiku-5-5',
    telegramToken: env.TELEGRAM_BOT_TOKEN,
    telegramChatId: String(env.TELEGRAM_CHAT_ID),

    feeds: parseJson('FEEDS_JSON', env.FEEDS_JSON, DEFAULT_FEEDS),
    xToken: env.X_BEARER_TOKEN || '',
    xAccounts: (env.X_ACCOUNTS || '').split(',').map((s) => s.trim().replace(/^@/, '')).filter(Boolean),

    maxDrafts: int(env.MAX_DRAFTS_PER_RUN, 12),
    autoPublish: /^(1|true|yes|on)$/i.test(String(env.AUTO_PUBLISH || '')),
    autoPublishMax: int(env.AUTO_PUBLISH_MAX, 8),
    maxPerSource: int(env.MAX_PER_SOURCE, 5),
    maxAgeHours: int(env.MAX_AGE_HOURS, 36),

    articlesTable: env.ARTICLES_TABLE || 'articles',
    articleColumns: { image_url: 'image_url', ...parseJson('ARTICLE_COLUMNS', env.ARTICLE_COLUMNS, DEFAULT_ARTICLE_COLUMNS) },
    defaultImage: env.DEFAULT_IMAGE_URL || '',
    sourceImages: !/^(0|false|no|off)$/i.test(String(env.USE_SOURCE_IMAGES || 'true')),
    articleExtra: parseJson('ARTICLE_EXTRA', env.ARTICLE_EXTRA, {}),
    byline: env.BYLINE || 'Nouvelles News Desk',

    deployRepo: env.SITE_REPO || '', // e.g. "yourname/nouvelles-news-next"
    deployToken: env.SITE_REPO_TOKEN || '', // GitHub token allowed to trigger that repo's workflow

    trends: {
      geo: (env.TRENDS_GEO || 'NG').toUpperCase(),
      rssUrl: env.TRENDS_RSS_URL || '',
      maxTerms: int(env.TRENDS_MAX_TERMS, 25),
      enrich: int(env.TRENDS_ENRICH, 15),
      top: int(env.TRENDS_TOP, 10),
      bingKey: env.BING_WEBMASTER_API_KEY || '',
      bingCountry: (env.BING_COUNTRY || 'ng').toLowerCase(),
      bingLanguage: env.BING_LANGUAGE || 'en-NG',
      seeds: (env.KEYWORD_SEEDS || 'news,naira,fuel price,jamb,football,exchange rate,electricity')
        .split(',').map((s) => s.trim()).filter(Boolean),
      plannerCsvDir: env.KEYWORD_PLANNER_CSV_DIR || 'data/keyword-planner',
      ads: {
        clientId: env.GOOGLE_ADS_CLIENT_ID || '',
        clientSecret: env.GOOGLE_ADS_CLIENT_SECRET || '',
        refreshToken: env.GOOGLE_ADS_REFRESH_TOKEN || '',
        customerId: (env.GOOGLE_ADS_CUSTOMER_ID || '').replace(/-/g, ''),
        loginCustomerId: (env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || '').replace(/-/g, ''),
        developerToken: env.GOOGLE_ADS_DEVELOPER_TOKEN || '',
        version: env.GOOGLE_ADS_API_VERSION || 'v23',
        geoTarget: env.GOOGLE_ADS_GEO_TARGET || 'geoTargetConstants/2566', // Nigeria
        language: env.GOOGLE_ADS_LANGUAGE || 'languageConstants/1000', // English
      },
    },
  };
}
