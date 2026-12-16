import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.js';
import { MemoryStore } from '../src/store.js';
import { Telegram } from '../src/telegram.js';
import { parseTraffic, parseTrendingRss } from '../src/trends/googleTrends.js';
import { parseBingDate, bingKeywordStats, enrichWithBing } from '../src/trends/bing.js';
import { parseKeywordPlannerExport, parseCount, loadKeywordPlannerFolder } from '../src/trends/csv.js';
import { mergeSimilar, scoreTopics } from '../src/trends/rank.js';
import { KeywordPlannerApi, KeywordPlannerCsv, makePlanner } from '../src/trends/planner.js';
import { suggestAngles } from '../src/trends/angles.js';
import { runTrends, splitMessages } from '../src/trendsRun.js';

const json = (o, status = 200) => new Response(JSON.stringify(o), { status });

test('parseTraffic', () => {
  assert.equal(parseTraffic('200+'), 200);
  assert.equal(parseTraffic('2K+'), 2000);
  assert.equal(parseTraffic('1M+'), 1000000);
  assert.equal(parseTraffic('20,000+'), 20000);
  assert.equal(parseTraffic('lots'), null);
  assert.equal(parseTraffic(undefined), null);
});

const FEED = `<?xml version="1.0"?><rss version="2.0" xmlns:ht="https://trends.google.com/trending/rss"><channel>
<item><title>naira rate</title><ht:approx_traffic>20,000+</ht:approx_traffic><pubDate>Sat, 12 Dec 2026 06:00:00 +0000</pubDate>
<ht:news_item><ht:news_item_title>Naira falls &amp; rises</ht:news_item_title><ht:news_item_url>https://n.test/1</ht:news_item_url><ht:news_item_source>Punch</ht:news_item_source></ht:news_item>
<ht:news_item><ht:news_item_title>Second</ht:news_item_title><ht:news_item_url>https://n.test/2</ht:news_item_url><ht:news_item_source>Vanguard</ht:news_item_source></ht:news_item></item>
<item><title>super eagles</title><ht:approx_traffic>2K+</ht:approx_traffic>
<ht:news_item><ht:news_item_title>Only one</ht:news_item_title><ht:news_item_url>https://n.test/3</ht:news_item_url><ht:news_item_source>TheCable</ht:news_item_source></ht:news_item></item>
<item><title>no traffic term</title></item>
</channel></rss>`;

test('parse trending RSS: several, one and zero news items; missing traffic', () => {
  const items = parseTrendingRss(FEED);
  assert.equal(items.length, 3);
  assert.equal(items[0].googleTraffic, 20000);
  assert.equal(items[0].news.length, 2);
  assert.equal(items[0].news[0].title, 'Naira falls & rises');
  assert.equal(items[1].news.length, 1);
  assert.equal(items[2].googleTraffic, null);
  assert.deepEqual(items[2].news, []);
});

test('Bing: date, 4-week average, empty, errors without leaking the key', async () => {
  assert.equal(parseBingDate('/Date(1764979200000)/').getTime(), 1764979200000);
  const week = (i, n) => ({ Date: `/Date(${1760000000000 + i * 604800000})/`, Impressions: n, Query: 'x' });
  const ok = async () => json({ d: [week(5, 999), week(0, 10), week(1, 20), week(2, 30), week(3, 40), week(4, 50)].reverse() });
  const r = await bingKeywordStats('naira', { apiKey: 'SECRETKEY', fetchImpl: ok });
  assert.equal(r.latest, 999);
  assert.equal(r.weeklyAvg, Math.round((30 + 40 + 50 + 999) / 4));
  assert.equal(await bingKeywordStats('x', { apiKey: 'k', fetchImpl: async () => json({ d: [] }) }), null);
  await assert.rejects(
    bingKeywordStats('x', { apiKey: 'SECRETKEY', fetchImpl: async () => { throw new Error('boom https://x?apikey=SECRETKEY'); } }),
    (e) => !e.message.includes('SECRETKEY'),
  );
  await assert.rejects(bingKeywordStats('x', { apiKey: 'SECRETKEY', fetchImpl: async () => json({}, 401) }), /BING_WEBMASTER_API_KEY/);
  const { map, failed } = await enrichWithBing(['a', 'b'], {
    apiKey: 'k',
    fetchImpl: async (u) => (String(u).includes('q=a') ? json({ d: [week(0, 5)] }) : json({}, 500)),
  });
  assert.equal(map.size, 1);
  assert.equal(failed, 1);
});

test('CSV: UTF-16 TSV with preamble, ranges, quoted UTF-8 CSV', () => {
  const tsv = 'Keyword Stats 2026\nDec 1 - Dec 31\nKeyword\tCurrency\tAvg. monthly searches\tCompetition\nnaira rate\tNGN\t10K – 100K\tHigh\njamb result\tNGN\t1000\tLow\n';
  const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(tsv, 'utf16le')]);
  const rows = parseKeywordPlannerExport(buf);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { term: 'naira rate', avgMonthly: 10000, approx: true, competition: 'HIGH' });
  assert.equal(rows[1].approx, false);
  const csv = 'Keyword,Avg. monthly searches\n"fuel price, today",1K – 10K\n';
  assert.equal(parseKeywordPlannerExport(csv)[0].term, 'fuel price, today');
  assert.deepEqual(parseKeywordPlannerExport('nothing useful'), []);
  assert.deepEqual(parseCount('1M – 10M'), { value: 1000000, approx: true });
  const dir = mkdtempSync(join(tmpdir(), 'kp-'));
  writeFileSync(join(dir, 'a.csv'), 'Keyword,Avg. monthly searches\nnaira,100\n');
  writeFileSync(join(dir, 'b.csv'), 'Keyword,Avg. monthly searches\nNaira,500\n');
  const merged = loadKeywordPlannerFolder(dir);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].avgMonthly, 500);
  assert.deepEqual(loadKeywordPlannerFolder('/no/such/dir'), []);
});

test('ranking and de-duplication', () => {
  const merged = mergeSimilar([
    { term: 'super eagles match', googleTraffic: 1000, news: [{ url: 'a' }] },
    { term: 'Super Eagles match', googleTraffic: 5000, news: [{ url: 'b' }] },
    { term: 'naira', googleTraffic: 200, news: [] },
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].news.length, 2);
  assert.equal(merged[0].googleTraffic, 5000);
  const ranked = scoreTopics([
    { term: 'a', googleTraffic: 100 },
    { term: 'b', googleTraffic: 10000, bingWeekly: 500 },
    { term: 'c' },
  ]);
  assert.deepEqual(ranked.map((t) => t.term), ['b', 'a', 'c']);
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[2].score, 0);
});

const ADS = { clientId: 'cid', clientSecret: 'cs', refreshToken: 'rt', customerId: '1234567890', loginCustomerId: '', developerToken: '', version: 'v23', geoTarget: 'geoTargetConstants/2566', language: 'languageConstants/1000' };

test('Keyword Planner API: token refresh, request shape, parsing, optional headers', async () => {
  const calls = [];
  const f = async (url, opts) => {
    calls.push({ url: String(url), opts });
    if (String(url).includes('oauth2')) return json({ access_token: 'AT', expires_in: 3600 });
    if (String(url).endsWith(':generateKeywordHistoricalMetrics'))
      return json({ results: [{ text: 'Naira Rate', keywordMetrics: { avgMonthlySearches: '12000', competition: 'LOW' } }, { text: 'none', keywordMetrics: {} }] });
    return json({ results: [{ text: 'a', keywordIdeaMetrics: { avgMonthlySearches: '5' } }, { text: 'b', keywordIdeaMetrics: { avgMonthlySearches: '50' } }] });
  };
  const p = new KeywordPlannerApi(ADS, f);
  const m = await p.historicalMetrics(['naira rate', 'none']);
  assert.equal(m.get('naira rate').avgMonthly, 12000);
  assert.equal(m.size, 1);
  const call = calls.find((c) => c.url.includes('generateKeywordHistoricalMetrics'));
  assert.equal(call.url, 'https://googleads.googleapis.com/v23/customers/1234567890:generateKeywordHistoricalMetrics');
  assert.equal(call.opts.headers.Authorization, 'Bearer AT');
  assert.equal(call.opts.headers['developer-token'], undefined);
  assert.equal(JSON.parse(call.opts.body).geoTargetConstants[0], 'geoTargetConstants/2566');
  const ideas = await p.ideas(['x'], 5);
  assert.deepEqual(ideas.map((i) => i.term), ['b', 'a']);
  assert.equal(calls.filter((c) => c.url.includes('oauth2')).length, 1); // token reused

  const calls2 = [];
  const p2 = new KeywordPlannerApi({ ...ADS, developerToken: 'DT', loginCustomerId: '999' }, async (u, o) => {
    calls2.push(o);
    return String(u).includes('oauth2') ? json({ access_token: 'AT' }) : json({ results: [] });
  });
  await p2.historicalMetrics(['x']);
  assert.equal(calls2[1].headers['developer-token'], 'DT');
  assert.equal(calls2[1].headers['login-customer-id'], '999');

  const bad = new KeywordPlannerApi(ADS, async (u) => (String(u).includes('oauth2') ? json({ error: 'invalid_grant' }, 400) : json({})));
  await assert.rejects(bad.historicalMetrics(['x']), /Google sign-in failed/);
  const denied = new KeywordPlannerApi(ADS, async (u) => (String(u).includes('oauth2') ? json({ access_token: 'a' }) : json({ error: { message: 'not allowed' } }, 403)));
  await assert.rejects(denied.historicalMetrics(['x']), /403: not allowed/);
});

test('makePlanner picks API, CSV or nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kp-'));
  assert.equal(makePlanner({ ads: ADS, plannerCsvDir: dir }) instanceof KeywordPlannerApi, true);
  assert.equal(makePlanner({ ads: {}, plannerCsvDir: dir }), null);
  writeFileSync(join(dir, 'x.csv'), 'Keyword,Avg. monthly searches\nnaira,100\n');
  assert.equal(makePlanner({ ads: {}, plannerCsvDir: dir }) instanceof KeywordPlannerCsv, true);
});

test('angles: parse, and fail gracefully', async () => {
  const topics = [{ term: 'Naira Rate', googleTraffic: 5, news: [{ title: 'h', source: 's' }] }];
  const good = async () => json({ content: [{ type: 'text', text: JSON.stringify({ topics: [{ term: 'Naira Rate', cover: true, intent: 'i', angle: 'a', category: 'business', keywords: ['k1'] }] }) }] });
  const r = await suggestAngles(topics, { apiKey: 'k', model: 'm', fetchImpl: good });
  assert.equal(r.angles.get('naira rate').category, 'Business');
  const bad = await suggestAngles(topics, { apiKey: 'k', model: 'm', fetchImpl: async () => json({ error: 'x' }, 400) });
  assert.equal(bad.angles.size, 0);
  assert.ok(bad.error);
});

test('splitMessages stays under the limit', () => {
  const blocks = Array.from({ length: 30 }, (_, i) => `block ${i} ` + 'x'.repeat(300));
  const msgs = splitMessages('H', blocks, 'footer');
  assert.ok(msgs.length > 1);
  assert.ok(msgs.every((m) => m.length <= 3800));
  assert.ok(msgs.at(-1).endsWith('footer'));
});

const CHAT = '111';
const ENV = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 's', ANTHROPIC_API_KEY: 'ak', TELEGRAM_BOT_TOKEN: '123:ABC', TELEGRAM_CHAT_ID: CHAT, BING_WEBMASTER_API_KEY: 'BK', TRENDS_TOP: '5' };

function net({ feed = FEED, bing = true, claude = true } = {}) {
  const sent = [];
  const f = async (url, opts = {}) => {
    const u = String(url);
    if (u.startsWith('https://api.telegram.org/')) {
      const method = u.split('/').pop();
      if (method === 'getChat') return json({ ok: true, result: { id: Number(CHAT) } });
      sent.push(JSON.parse(opts.body));
      return json({ ok: true, result: { message_id: sent.length } });
    }
    if (u.startsWith('https://trends.google.com/')) return feed ? new Response(feed) : new Response('no', { status: 500 });
    if (u.startsWith('https://ssl.bing.com/')) {
      if (!bing) return json({}, 500);
      return json({ d: u.includes('naira') ? [{ Date: '/Date(1764979200000)/', Impressions: 700 }] : [] });
    }
    if (u.startsWith('https://api.anthropic.com/')) {
      if (!claude) return json({ error: 'x' }, 400);
      return json({ content: [{ type: 'text', text: JSON.stringify({ topics: [{ term: 'naira rate', cover: true, intent: 'Wants <today> rate & news', angle: 'Why the naira moved this week', category: 'Business', keywords: ['dollar rate'] }] }) }] });
    }
    throw new Error('unexpected ' + u);
  };
  return { f, sent };
}

async function run(n, cfgEnv = ENV, planner = null) {
  const cfg = loadConfig(cfgEnv, 'trends');
  const store = new MemoryStore();
  const tg = new Telegram(cfg.telegramToken, cfg.telegramChatId, n.f);
  const r = await runTrends({ cfg, store, tg, fetchImpl: n.f, planner, now: new Date('2026-12-12T05:00:00Z'), log: () => {} });
  return { r, store };
}

test('end to end: digest, escaping, storage, missing sources reported', async () => {
  const n = net();
  const { r, store } = await run(n);
  assert.equal(r.ok, true);
  assert.equal(store.trendTopics.length, 3);
  const text = n.sent.map((m) => m.text).join('\n');
  assert.ok(text.includes('Why the naira moved this week'));
  assert.ok(text.includes('Wants &lt;today&gt; rate &amp; news'));
  assert.ok(text.includes('Bing: data for 1 of 3 terms'));
  assert.ok(text.includes('Keyword Planner: not connected'));
  assert.ok(n.sent.every((m) => m.text.length <= 4096 && m.parse_mode === 'HTML'));
  assert.equal(store.trendTopics.find((t) => t.term === 'naira rate').bing_weekly, 700);
  // running twice on the same day does not duplicate rows
  await runTrends({ cfg: loadConfig(ENV, 'trends'), store, tg: new Telegram('123:ABC', CHAT, n.f), fetchImpl: n.f, planner: null, now: new Date('2026-12-12T06:00:00Z'), log: () => {} });
  assert.equal(store.trendTopics.length, 3);
});

test('end to end: Google Trends down sends a notice; Claude and Bing down still send a digest', async () => {
  const down = net({ feed: null });
  const a = await run(down);
  assert.equal(a.r.ok, false);
  assert.ok(down.sent[0].text.includes('Google Trends failed'));

  const degraded = net({ bing: false, claude: false });
  const b = await run(degraded);
  assert.equal(b.r.ok, true);
  const text = degraded.sent.map((m) => m.text).join('\n');
  assert.ok(text.includes('naira rate'));
  assert.ok(text.includes('Story angles unavailable'));
  assert.ok(text.includes('errors'));
});

test('end to end with a Keyword Planner export', async () => {
  const planner = new KeywordPlannerCsv([{ term: 'naira rate', avgMonthly: 10000, approx: true, competition: 'HIGH' }, { term: 'jamb', avgMonthly: 90000, approx: false }]);
  const n = net();
  const { store } = await run(n, ENV, planner);
  assert.equal(store.trendTopics.find((t) => t.term === 'naira rate').planner_volume, 10000);
  const text = n.sent.map((m) => m.text).join('\n');
  assert.ok(text.includes('Keyword Planner 10,000+/mo'));
  assert.ok(text.includes('Steady searches'));
});

test('config: trends mode needs the Claude key', () => {
  const { ANTHROPIC_API_KEY, ...rest } = ENV;
  assert.throws(() => loadConfig(rest, 'trends'), /ANTHROPIC_API_KEY/);
  assert.equal(loadConfig(ENV, 'trends').trends.geo, 'NG');
});
