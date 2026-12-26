import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.js';
import { SupabaseStore } from './store.js';
import { Telegram, unpublishKeyboard } from './telegram.js';
import { escapeHtml } from './util.js';
import { fetchTrending } from './trends/googleTrends.js';
import { enrichWithBing } from './trends/bing.js';
import { makePlanner } from './trends/planner.js';
import { mergeSimilar, scoreTopics } from './trends/rank.js';
import { suggestAngles } from './trends/angles.js';

const MAX_MSG = 3800; // Telegram's limit is 4096 characters

const fmt = (n) => (typeof n === 'number' ? n.toLocaleString('en-US') : null);

/** Telegram HTML for one topic. */
export function formatTopic(t, a) {
  const nums = [
    t.googleTraffic ? `Google ${fmt(t.googleTraffic)}+` : null,
    typeof t.plannerVolume === 'number' ? `Keyword Planner ${fmt(t.plannerVolume)}${t.plannerApprox ? '+' : ''}/mo` : null,
    typeof t.bingWeekly === 'number' ? `Bing ${fmt(t.bingWeekly)}/wk` : null,
  ].filter(Boolean);
  const lines = [`<b>${t.rank}. ${escapeHtml(t.term)}</b>${a && a.cover === false ? ' <i>(probably skip)</i>' : ''}`];
  if (nums.length) lines.push(escapeHtml(nums.join(' · ')));
  if (a?.intent) lines.push(`People want: ${escapeHtml(a.intent)}`);
  if (a?.angle) lines.push(`💡 ${escapeHtml(a.angle)}${a.category ? ` <i>[${escapeHtml(a.category)}]</i>` : ''}`);
  if (a?.keywords?.length) lines.push(`Also use: ${escapeHtml(a.keywords.join(', '))}`);
  const n = t.news?.[0];
  if (n?.url) lines.push(`<a href="${escapeHtml(n.url)}">${escapeHtml(n.source || 'News')}: ${escapeHtml((n.title || '').slice(0, 80))}</a>`);
  return lines.join('\n');
}

/** Packs blocks into messages that stay under Telegram's limit. */
export function splitMessages(header, blocks, footer) {
  const out = [];
  let cur = header;
  for (const b of blocks) {
    const piece = b.length > MAX_MSG ? b.slice(0, MAX_MSG - 1) + '…' : b;
    if ((cur + '\n\n' + piece).length > MAX_MSG) {
      out.push(cur);
      cur = piece;
    } else {
      cur = cur ? cur + '\n\n' + piece : piece;
    }
  }
  if (footer) cur = (cur + '\n\n' + footer).length > MAX_MSG ? (out.push(cur), footer) : cur + '\n\n' + footer;
  if (cur) out.push(cur);
  return out;
}

export async function runTrends({
  cfg,
  store,
  tg,
  fetchImpl = globalThis.fetch,
  planner = undefined,
  now = new Date(),
  log = console.log,
}) {
  const tc = cfg.trends;
  await tg.verify();
  const day = now.toISOString().slice(0, 10);
  const notes = [];

  // 1. what is trending on Google right now
  let trending;
  try {
    trending = await fetchTrending({ geo: tc.geo, url: tc.rssUrl || undefined, fetchImpl });
  } catch (e) {
    await tg.sendText(`⚠️ Trends agent: Google Trends failed (${e.message.slice(0, 250)}). Nothing was sent today.`);
    log('google trends failed: ' + e.message);
    return { ok: false, error: e.message };
  }
  trending = trending.slice(0, tc.maxTerms);
  let topics = mergeSimilar(trending);
  const toEnrich = topics.slice(0, tc.enrich);

  // 2. Bing
  const bingTerms = toEnrich.map((t) => t.term);
  let bingLine = 'Bing: not connected (add BING_WEBMASTER_API_KEY)';
  if (tc.bingKey) {
    const { map, failed, errors } = await enrichWithBing(bingTerms, {
      apiKey: tc.bingKey,
      country: tc.bingCountry,
      language: tc.bingLanguage,
      fetchImpl,
    });
    for (const t of toEnrich) {
      const s = map.get(t.term);
      if (s) t.bingWeekly = s.weeklyAvg;
    }
    const none = bingTerms.length - map.size;
    bingLine = `Bing: data for ${map.size} of ${bingTerms.length} terms${failed ? `, ${failed} errors (${[...errors][0]})` : none ? ' (Bing has no data on the rest)' : ''}`;
  }
  notes.push(bingLine);

  // 3. Keyword Planner
  if (planner === undefined) planner = makePlanner(tc, fetchImpl);
  let plannerLine = 'Keyword Planner: not connected (see README)';
  if (planner) {
    try {
      const metrics = await planner.historicalMetrics(bingTerms);
      for (const t of toEnrich) {
        const m = metrics.get(t.term.toLowerCase());
        if (m) {
          t.plannerVolume = m.avgMonthly;
          t.plannerApprox = !!m.approx;
        }
      }
      plannerLine = `Keyword Planner (${planner.kind}): data for ${metrics.size} of ${bingTerms.length} terms`;
    } catch (e) {
      plannerLine = `Keyword Planner failed: ${e.message.slice(0, 200)}`;
    }
  }
  notes.push(plannerLine);

  // 4. rank, pick the top, ask Claude for angles
  const ranked = scoreTopics(topics).slice(0, tc.top);
  const { angles, error: angleError } = await suggestAngles(ranked, {
    apiKey: cfg.anthropicKey,
    model: cfg.model,
    fetchImpl,
  });
  if (angleError) notes.push(`Story angles unavailable: ${angleError.slice(0, 150)}`);

  // 5. evergreen ideas from the seed words
  let evergreen = [];
  if (planner && tc.seeds.length) {
    try {
      evergreen = await planner.ideas(tc.seeds, 10);
    } catch (e) {
      notes.push(`Evergreen ideas failed: ${e.message.slice(0, 150)}`);
    }
  }

  // 6. save
  try {
    await store.upsertTrendTopics(
      ranked.map((t) => {
        const a = angles.get(t.term.toLowerCase());
        return {
          day,
          term: t.term,
          rank: t.rank,
          score: t.score,
          google_traffic: t.googleTraffic ?? null,
          bing_weekly: t.bingWeekly ?? null,
          planner_volume: t.plannerVolume ?? null,
          news: t.news || [],
          angle: a?.angle || null,
          category: a?.category || null,
        };
      }),
    );
  } catch (e) {
    notes.push(`Saving to Supabase failed (run sql/trends.sql?): ${e.message.slice(0, 150)}`);
  }

  // 7. digest
  const blocks = ranked.map((t) => formatTopic(t, angles.get(t.term.toLowerCase())));
  if (evergreen.length) {
    blocks.push(
      '<b>🔎 Steady searches (Keyword Planner)</b>\n' +
        evergreen.map((e) => `${escapeHtml(e.term)} – ${fmt(e.avgMonthly)}${e.approx ? '+' : ''}/mo`).join('\n'),
    );
  }
  const header = `<b>📈 Trending in ${escapeHtml(tc.geo)} · ${day}</b>`;
  const footer = '<i>' + notes.map(escapeHtml).join('\n') + '</i>';
  const messages = splitMessages(header, blocks, footer);
  for (const m of messages) await tg.sendHtml(m);

  const stats = { topics: ranked.length, messages: messages.length, notes };
  log(JSON.stringify(stats));
  return { ok: true, ...stats, ranked };
}

async function main() {
  const cfg = loadConfig(process.env, 'trends');
  const store = new SupabaseStore(cfg.supabaseUrl, cfg.supabaseKey, { articlesTable: cfg.articlesTable });
  const tg = new Telegram(cfg.telegramToken, cfg.telegramChatId);
  const r = await runTrends({ cfg, store, tg });
  if (!r.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
