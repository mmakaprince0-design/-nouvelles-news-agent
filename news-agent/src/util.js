import { createHash } from 'node:crypto';

function safeCodePoint(n) {
  try {
    return String.fromCodePoint(n);
  } catch {
    return '';
  }
}

export function decodeEntities(s = '') {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeCodePoint(parseInt(d, 10)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function stripHtml(s = '') {
  const noTags = String(s)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ');
  return decodeEntities(noTags)
    .replace(/\s+/g, ' ')
    .replace(/The post .{0,200}? appeared first on .{0,100}$/i, '')
    .trim();
}

export function escapeHtml(s = '') {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const TRACKING = /^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|ref$|ref_src$|igshid$)/i;

export function normalizeUrl(u = '') {
  try {
    const url = new URL(String(u).trim());
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING.test(key)) url.searchParams.delete(key);
    }
    url.hostname = url.hostname.toLowerCase();
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    return url.toString();
  } catch {
    return String(u).trim();
  }
}

const words = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

export function jaccard(a, b) {
  const x = new Set(words(a).filter((w) => w.length > 2));
  const y = new Set(words(b).filter((w) => w.length > 2));
  if (!x.size || !y.size) return 0;
  let inter = 0;
  for (const w of x) if (y.has(w)) inter++;
  return inter / (x.size + y.size - inter);
}

// 0.4 catches the same story reworded by two outlets, while keeping different stories apart.
export function isSimilarTitle(a, b, threshold = 0.4) {
  return jaccard(a, b) >= threshold;
}

/** Length (in words) of the longest run of consecutive words that appears in both texts. */
export function longestSharedRun(a, b) {
  const x = words(a);
  const y = words(b);
  if (!x.length || !y.length) return 0;
  let best = 0;
  let prev = new Array(y.length + 1).fill(0);
  for (let i = 1; i <= x.length; i++) {
    const cur = new Array(y.length + 1).fill(0);
    for (let j = 1; j <= y.length; j++) {
      if (x[i - 1] === y[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > best) best = cur[j];
      }
    }
    prev = cur;
  }
  return best;
}

export function wordCount(s) {
  return words(s).length;
}

export function slugify(s = '') {
  return String(s)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function hash8(s = '') {
  return createHash('sha1').update(String(s)).digest('hex').slice(0, 8);
}

const PIRACY = /\b(1080p|720p|480p|2160p|web-?dl|web-?rip|blu-?ray|brrip|hdrip|hdtv|x264|x265|h\.?264|torrent|yify)\b/i;
const EMAIL = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;

/** Catches junk like pirated release names or posts with personal emails in the title. */
export function isSpam(title = '') {
  return PIRACY.test(title) || EMAIL.test(title);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
