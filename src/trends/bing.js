// Bing keyword data from the Bing Webmaster API (GetKeywordStats), using the API key you create in
// Bing Webmaster Tools > Settings > API Access. It returns weekly search impressions for a keyword.
// Bing may have little or no data for small markets, so some terms will come back empty.

const BASE = 'https://ssl.bing.com/webmaster/api.svc/json/GetKeywordStats';

/** Bing returns dates like "/Date(1764979200000)/" */
export function parseBingDate(s) {
  const m = /\/Date\((-?\d+)/.exec(String(s));
  return m ? new Date(Number(m[1])) : null;
}

export async function bingKeywordStats(term, { apiKey, country = 'ng', language = 'en-NG', fetchImpl = globalThis.fetch }) {
  const url =
    `${BASE}?q=${encodeURIComponent(term)}&country=${encodeURIComponent(country)}` +
    `&language=${encodeURIComponent(language)}&apikey=${encodeURIComponent(apiKey)}`;

  let res;
  try {
    res = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
  } catch (e) {
    // never let the API key leak into logs
    throw new Error(`Bing request failed: ${String(e.message).split(apiKey).join('***')}`);
  }
  if (!res.ok) {
    throw new Error(`Bing API ${res.status}${res.status === 401 || res.status === 403 ? ' (check BING_WEBMASTER_API_KEY)' : ''}`);
  }
  const data = await res.json();
  const rows = (data.d || [])
    .map((r) => ({ date: parseBingDate(r.Date), impressions: Number(r.Impressions) || 0 }))
    .filter((r) => r.date)
    .sort((a, b) => a.date - b.date);
  if (!rows.length) return null;

  const last = rows.slice(-4);
  return {
    weeklyAvg: Math.round(last.reduce((s, r) => s + r.impressions, 0) / last.length),
    latest: rows.at(-1).impressions,
    weeks: rows.length,
  };
}

/** Looks up many terms, a few at a time. A failing term never stops the rest. */
export async function enrichWithBing(terms, opts, concurrency = 3) {
  const map = new Map();
  const errors = new Set();
  let failed = 0;
  let next = 0;

  async function worker() {
    while (next < terms.length) {
      const term = terms[next++];
      try {
        const stats = await bingKeywordStats(term, opts);
        if (stats) map.set(term, stats);
      } catch (e) {
        failed++;
        errors.add(e.message);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, terms.length) }, worker));
  return { map, failed, errors: [...errors].slice(0, 2) };
}
