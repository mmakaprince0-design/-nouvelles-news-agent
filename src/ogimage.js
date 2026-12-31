import { cleanImageUrl } from './rss.js';
import { stripHtml } from './util.js';

const META = /<meta\b[^>]*>/gi;

function attr(tag, name) {
  const m = tag.match(new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
  return m ? m[2] ?? m[3] : null;
}

/** Pulls the preview picture (og:image / twitter:image) out of a page's HTML. */
export function findOgImage(html, pageUrl = '') {
  const found = [];
  for (const tag of String(html).slice(0, 300000).match(META) || []) {
    const key = (attr(tag, 'property') || attr(tag, 'name') || '').toLowerCase();
    if (key === 'og:image' || key === 'og:image:secure_url' || key === 'twitter:image' || key === 'twitter:image:src') {
      const content = attr(tag, 'content');
      if (content) found.push(content);
    }
  }
  for (const raw of found) {
    let u = raw.trim();
    try {
      u = new URL(u, pageUrl || undefined).href;
    } catch {
      continue;
    }
    const ok = cleanImageUrl(u);
    if (ok) return ok;
  }
  return null;
}

/** Downloads a story page and returns its preview picture, or null. Never throws. */
export async function fetchOgImage(url, fetchImpl = globalThis.fetch, timeoutMs = 10000) {
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'NouvellesNewsAgent/1.0 (+https://nouvelles-news.com)', Accept: 'text/html' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res || !res.ok) return null;
    return findOgImage(await res.text(), url);
  } catch {
    return null;
  }
}

/** Pulls the readable paragraphs out of a story page (up to maxChars). */
export function findArticleText(html, maxChars = 6000) {
  const cleaned = String(html)
    .slice(0, 600000)
    .replace(/<(script|style|noscript|svg|form|nav|footer|aside)\b[\s\S]*?<\/\1>/gi, ' ');
  const paras = [];
  for (const m of cleaned.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const t = stripHtml(m[1]).replace(/\s+/g, ' ').trim();
    if (t.length >= 60 && !/^(read also|related|click|follow us|download|advert)/i.test(t)) paras.push(t);
  }
  return paras.join('\n').slice(0, maxChars);
}

/** One download that returns both the preview picture and the story text. Never throws. */
export async function fetchPage(url, fetchImpl = globalThis.fetch, timeoutMs = 10000) {
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'NouvellesNewsAgent/1.0 (+https://nouvelles-news.com)', Accept: 'text/html' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res || !res.ok) return { image: null, text: '' };
    const html = await res.text();
    return { image: findOgImage(html, url), text: findArticleText(html) };
  } catch {
    return { image: null, text: '' };
  }
}