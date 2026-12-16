// Keyword Planner data, from one of two places:
//   1. KeywordPlannerApi: the Google Ads API (needs a Google Ads account and approved API access).
//   2. KeywordPlannerCsv: files you export from Keyword Planner and commit to data/keyword-planner/.
// Both give the same two answers: monthly searches for exact terms, and top "ideas" for seed words.
//
// NOTE: the API code follows Google's documented REST shape for KeywordPlanIdeaService but has not
// been run against a live account. Google changes API versions often: set GOOGLE_ADS_API_VERSION to
// a version listed on developers.google.com/google-ads/api/docs/release-notes if you get a 404.

import { loadKeywordPlannerFolder } from './csv.js';

const key = (s) => String(s).trim().toLowerCase();

export class KeywordPlannerApi {
  constructor(ads, fetchImpl = globalThis.fetch) {
    this.ads = ads;
    this.fetchImpl = fetchImpl;
    this.kind = 'Google Ads API';
    this._token = null;
  }

  async accessToken() {
    if (this._token && this._token.expires > Date.now() + 60000) return this._token.value;
    const res = await this.fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.ads.clientId,
        client_secret: this.ads.clientSecret,
        refresh_token: this.ads.refreshToken,
        grant_type: 'refresh_token',
      }).toString(),
      signal: AbortSignal.timeout(30000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      throw new Error(`Google sign-in failed (${res.status}): ${data.error_description || data.error || 'check the Google Ads credentials'}`);
    }
    this._token = { value: data.access_token, expires: Date.now() + (data.expires_in || 3600) * 1000 };
    return this._token.value;
  }

  async post(method, body) {
    const headers = {
      Authorization: `Bearer ${await this.accessToken()}`,
      'content-type': 'application/json',
    };
    if (this.ads.developerToken) headers['developer-token'] = this.ads.developerToken;
    if (this.ads.loginCustomerId) headers['login-customer-id'] = this.ads.loginCustomerId;

    const url = `https://googleads.googleapis.com/${this.ads.version}/customers/${this.ads.customerId}:${method}`;
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
    const raw = await res.text();
    if (!res.ok) {
      let msg = raw.slice(0, 250);
      try {
        msg = JSON.parse(raw).error?.message || msg;
      } catch {
        /* keep raw text */
      }
      throw new Error(`Google Ads API ${res.status}: ${msg}`);
    }
    return raw ? JSON.parse(raw) : {};
  }

  base() {
    return {
      geoTargetConstants: [this.ads.geoTarget],
      language: this.ads.language,
      keywordPlanNetwork: 'GOOGLE_SEARCH',
    };
  }

  /** Exact monthly searches for a list of terms. Returns Map(lowercase term -> {avgMonthly, competition}). */
  async historicalMetrics(terms) {
    const out = new Map();
    for (let i = 0; i < terms.length; i += 100) {
      const data = await this.post('generateKeywordHistoricalMetrics', {
        keywords: terms.slice(i, i + 100),
        ...this.base(),
        includeAdultKeywords: false,
      });
      for (const r of data.results || []) {
        const m = r.keywordMetrics;
        if (m && m.avgMonthlySearches != null) {
          out.set(key(r.text), { avgMonthly: Number(m.avgMonthlySearches), competition: m.competition || null });
        }
      }
    }
    return out;
  }

  /** Related searches for seed words, most searched first. */
  async ideas(seeds, limit = 10) {
    if (!seeds.length) return [];
    const data = await this.post('generateKeywordIdeas', {
      ...this.base(),
      keywordSeed: { keywords: seeds.slice(0, 20) },
      pageSize: 100,
      includeAdultKeywords: false,
    });
    return (data.results || [])
      .map((r) => ({
        term: r.text,
        avgMonthly: Number(r.keywordIdeaMetrics?.avgMonthlySearches ?? 0),
        competition: r.keywordIdeaMetrics?.competition || null,
      }))
      .filter((r) => r.term && r.avgMonthly > 0)
      .sort((a, b) => b.avgMonthly - a.avgMonthly)
      .slice(0, limit);
  }
}

export class KeywordPlannerCsv {
  constructor(rows) {
    this.rows = rows;
    this.kind = 'Keyword Planner export';
    this.byTerm = new Map(rows.map((r) => [key(r.term), r]));
  }

  async historicalMetrics(terms) {
    const out = new Map();
    for (const t of terms) {
      const r = this.byTerm.get(key(t));
      if (r) out.set(key(t), { avgMonthly: r.avgMonthly, competition: r.competition, approx: !!r.approx });
    }
    return out;
  }

  async ideas(_seeds, limit = 10) {
    return [...this.rows].sort((a, b) => b.avgMonthly - a.avgMonthly).slice(0, limit);
  }
}

export function adsConfigured(ads) {
  return Boolean(ads.clientId && ads.clientSecret && ads.refreshToken && ads.customerId);
}

/** Picks the API if its credentials are set, otherwise exported files, otherwise nothing. */
export function makePlanner(trendsCfg, fetchImpl = globalThis.fetch) {
  if (adsConfigured(trendsCfg.ads)) return new KeywordPlannerApi(trendsCfg.ads, fetchImpl);
  const rows = loadKeywordPlannerFolder(trendsCfg.plannerCsvDir);
  return rows.length ? new KeywordPlannerCsv(rows) : null;
}
