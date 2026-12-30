import { XMLParser } from 'fast-xml-parser';
import { stripHtml } from './util.js';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
});

const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

const text = (v) => {
  if (v == null) return '';
  if (typeof v === 'object') return String(v['#text'] ?? '');
  return String(v);
};

const toDate = (v) => {
  const s = text(v);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
};
const BAD_IMAGE = /(pixel|spacer|1x1|blank|gravatar|avatar|logo|favicon|emoji|\.svg|\.gif($|\?))/i;

    export function cleanImageUrl(u) {
  let url = String(u || '').trim().replace(/&amp;/g, '&');
  if (url.startsWith('//')) url = `https:${url}`;
  if (url.startsWith('http://')) url = `https://${url.slice(7)}`;
  if (!url.startsWith('https://') || url.length > 500 || BAD_IMAGE.test(url)) return null;
  return url;
}

export function findImage(it) {
  const found = [];
  for (const m of arr(it['media:content'])) {
    if (m && !/video|audio/i.test(`${m['@_medium'] || ''}${m['@_type'] || ''}`)) found.push(m['@_url']);
  }
  for (const m of arr(it['media:thumbnail'])) found.push(m?.['@_url']);
  for (const e of arr(it.enclosure)) if (/^image\//i.test(e?.['@_type'] || '')) found.push(e['@_url']);
  const html = `${text(it['content:encoded'])} ${text(it.description)}`;
  const tag = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (tag) found.push(tag[1]);
  for (const u of found) {
    const ok = cleanImageUrl(u);
    if (ok) return ok;
  }
  return null;
}
/** Parse an RSS 2.0 or Atom document into a flat list of leads. */
export function parseFeed(xml, sourceName) {
  const doc = parser.parse(xml);
  const out = [];

  for (const it of arr(doc?.rss?.channel?.item)) {
    const url = text(it.link) || (it.guid && text(it.guid).startsWith('http') ? text(it.guid) : '');
    const excerpt = stripHtml(text(it.description) || text(it['content:encoded'])).slice(0, 1200);
    out.push({
      source: sourceName,
      title: stripHtml(text(it.title)),
      url,
      excerpt,
      image: findImage(it),
      publishedAt: toDate(it.pubDate) || toDate(it['dc:date']),
    });
  }

  for (const e of arr(doc?.feed?.entry)) {
    const links = arr(e.link);
    const alt = links.find((l) => l?.['@_rel'] === 'alternate') || links[0];
    const url = alt ? alt['@_href'] || text(alt) : '';
    const excerpt = stripHtml(text(e.summary) || text(e.content)).slice(0, 1200);
    out.push({
      source: sourceName,
      title: stripHtml(text(e.title)),
      url,
      excerpt,
      publishedAt: toDate(e.published) || toDate(e.updated),
    });
  }

  return out;
}

export async function fetchText(url, fetchImpl = globalThis.fetch, timeoutMs = 20000) {
  const res = await fetchImpl(url, {
    headers: {
      'User-Agent': 'NouvellesNewsAgent/1.0 (+https://nouvelles-news.com)',
      Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

/** Fetch all feeds; a broken feed never stops the others. */
export async function collectFeeds(feeds, fetchImpl = globalThis.fetch) {
  const results = await Promise.allSettled(
    feeds.map(async (f) => parseFeed(await fetchText(f.url, fetchImpl), f.name)),
  );
  const items = [];
  const failed = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') items.push(...r.value);
    else failed.push(`${feeds[i].name}: ${r.reason?.message || r.reason}`);
  });
  return { items, failed };
}
