// Google Trends "Trending now". Google offers an RSS export on that page, which is the free,
// official way to read it today (the proper Trends API is an invitation-only alpha).
//
// NOTE: written against the feed format as I know it, and tested only on a sample I wrote myself,
// because the workspace this was built in could not reach trends.google.com. If Google changes the
// feed, the daily Telegram message will say "Google Trends failed" and tell you what went wrong.
// Override the address with TRENDS_RSS_URL if Google moves it.

import { XMLParser } from 'fast-xml-parser';
import { fetchText } from '../rss.js';
import { stripHtml } from '../util.js';

const parser = new XMLParser({ ignoreAttributes: true, trimValues: true });
const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const str = (v) => (v == null ? '' : typeof v === 'object' ? String(v['#text'] ?? '') : String(v));

export const trendsUrl = (geo = 'NG') => `https://trends.google.com/trending/rss?geo=${encodeURIComponent(geo)}`;

/** "200+" -> 200, "2K+" -> 2000, "1M+" -> 1000000, "20,000+" -> 20000, anything else -> null */
export function parseTraffic(s) {
  const m = String(s ?? '')
    .replace(/,/g, '')
    .trim()
    .match(/^([\d.]+)\s*([KkMmBb])?\s*\+?$/);
  if (!m) return null;
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1;
  const n = Math.round(parseFloat(m[1]) * mult);
  return Number.isFinite(n) ? n : null;
}

export function parseTrendingRss(xml) {
  const doc = parser.parse(xml);
  const items = arr(doc?.rss?.channel?.item);
  const out = [];
  for (const it of items) {
    const term = stripHtml(str(it.title));
    if (!term) continue;
    const date = new Date(str(it.pubDate));
    out.push({
      term,
      googleTraffic: parseTraffic(str(it['ht:approx_traffic'])),
      publishedAt: Number.isNaN(date.getTime()) ? null : date,
      news: arr(it['ht:news_item'])
        .map((n) => ({
          title: stripHtml(str(n['ht:news_item_title'])),
          url: str(n['ht:news_item_url']),
          source: stripHtml(str(n['ht:news_item_source'])),
        }))
        .filter((n) => n.title),
    });
  }
  return out;
}

export async function fetchTrending({ geo = 'NG', url, fetchImpl = globalThis.fetch } = {}) {
  const xml = await fetchText(url || trendsUrl(geo), fetchImpl);
  const items = parseTrendingRss(xml);
  if (!items.length) {
    throw new Error('Google Trends feed returned no items (the address or format may have changed)');
  }
  return items;
}
