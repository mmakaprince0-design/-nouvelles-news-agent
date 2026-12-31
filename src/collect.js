import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.js';
import { autoPublishVerdict } from './autopublish.js';
import { triggerDeploy as defaultDeploy } from './deploy.js';
import { draftArticle } from './draft.js';
import { publishDraft } from './publish.js';
import { collectFeeds } from './rss.js';
import { fetchOgImage, fetchPage } from './ogimage.js';
import { SupabaseStore } from './store.js';
import { Telegram, unpublishKeyboard } from './telegram.js';
import { fetchXPosts } from './x.js';
import { isSimilarTitle, isSpam, normalizeUrl, sleep } from './util.js';

/**
 * Pure step: clean, de-duplicate and rank leads. No network.
 */
export function prepareItems(items, { now = new Date(), maxAgeHours = 36, maxPerSource = 5 } = {}) {
  const cutoff = now.getTime() - maxAgeHours * 3600 * 1000;
  const cleaned = [];

  for (const raw of items) {
    if (!raw.title || !raw.url) continue;
    if (isSpam(raw.title)) continue;
    if (raw.publishedAt && raw.publishedAt.getTime() < cutoff) continue;
    cleaned.push({ ...raw, url: normalizeUrl(raw.url) });
  }

  // newest first; leads with no date go last
  cleaned.sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));

  const seenUrls = new Set();
  const kept = [];
  const perSource = new Map();
  for (const item of cleaned) {
    if (seenUrls.has(item.url)) continue;
    if (kept.some((k) => isSimilarTitle(k.title, item.title))) continue;
    const n = perSource.get(item.source) || 0;
    if (n >= maxPerSource) continue;
    perSource.set(item.source, n + 1);
    seenUrls.add(item.url);
    kept.push(item);
  }
  return kept;
}

export async function runCollect({
  cfg,
  store,
  tg,
  fetchImpl = globalThis.fetch,
   draftFn,
  deploy = defaultDeploy,
  now = new Date(),
  log = console.log,
  pauseMs = 400,
}) {
  await tg.verify(); // stop early (before spending on Claude) if Telegram is not set up

  const draft = draftFn || ((item) => draftArticle(item, { apiKey: cfg.anthropicKey, model: cfg.model, fetchImpl }));
  const stats = { fetched: 0, candidates: 0, drafted: 0, skipped: 0, autoPublished: 0, held: 0, heldReasons: {}, deploy: 'not needed', failedFeeds: [], errors: [] };

  const { items: feedItems, failed } = await collectFeeds(cfg.feeds, fetchImpl);
  stats.failedFeeds = failed;
  let items = feedItems;

  if (cfg.xToken && cfg.xAccounts.length) {
    try {
      items = items.concat(
        await fetchXPosts({ token: cfg.xToken, accounts: cfg.xAccounts, sinceHours: cfg.maxAgeHours, fetchImpl, now }),
      );
    } catch (e) {
      stats.errors.push(`X: ${e.message}`);
    }
  }
  stats.fetched = items.length;

  let leads = prepareItems(items, { now, maxAgeHours: cfg.maxAgeHours, maxPerSource: cfg.maxPerSource });

  // drop anything already handled in the last 7 days (drafted, skipped, approved or rejected)
  const since = new Date(now.getTime() - 7 * 24 * 3600 * 1000).toISOString();
  const seen = await store.recentDrafts(since);
  const seenUrls = new Set(seen.map((s) => s.source_url));
  leads = leads.filter(
    (l) => !seenUrls.has(l.url) && !seen.some((s) => s.source_title && isSimilarTitle(s.source_title, l.title)),
  );
  stats.candidates = leads.length;

  let calls = 0;
  for (const item of leads) {
    if (stats.drafted >= cfg.maxDrafts || calls >= cfg.maxDrafts * 3) break;
    calls++;

    let d;
        // read the story page so the draft can be written from the full facts, not a two-line excerpt
    if (item.url) {
      const page = await fetchPage(item.url, fetchImpl);
      if (!item.image && page.image) item.image = page.image;
      if (page.text.length > String(item.excerpt || '').length) item.excerpt = page.text;
    }
    try {
      d = await draft(item);
    } catch (e) {
      stats.errors.push(`${item.source}: ${e.message}`);
      continue;
    }

    const base = {
      source_name: item.source,
      source_url: item.url,
      source_title: item.title,
      image_url: (cfg.sourceImages ? item.image : null) || cfg.defaultImage || null,
      source_published_at: item.publishedAt ? item.publishedAt.toISOString() : null,
    };
        // many feeds carry no picture, so read the story page's own preview image
    if (d.keep && cfg.sourceImages && !item.image && item.url) {
      item.image = await fetchOgImage(item.url, fetchImpl);
    }
    if (!d.keep) {
      await store.insertDraft({ ...base, status: 'skipped', error: d.skipReason });
      stats.skipped++;
      continue;
    }

    const row = await store.insertDraft({
      ...base,
      headline: d.headline,
      summary: d.summary,
      category: d.category,
      confidence: d.confidence,
      status: 'pending',
    });
    if (!row) continue; // already stored

    let sendOpts = {};
    if (cfg.autoPublish) {
      const verdict = autoPublishVerdict({ ...row, image_url: row.image_url || base.image_url });
      if (verdict.ok && stats.autoPublished < cfg.autoPublishMax) {
        const claimed = await store.claimDraft(row.id, 'approved', ['pending']);
        if (claimed) {
          const result = await publishDraft({ ...claimed, image_url: claimed.image_url || base.image_url }, store, cfg, now);
          if (result.ok) {
            stats.autoPublished++;
            row.status = 'published';
            sendOpts = { status: '✅ Published automatically. Tap Unpublish if this is wrong.', buttons: unpublishKeyboard(row.id) };
          } else {
            stats.errors.push(`Publish: ${result.error}`);
          }
        }
       } else {
        stats.held++;
        const why = verdict.ok ? 'daily limit reached' : verdict.reason;
        stats.heldReasons[why] = (stats.heldReasons[why] || 0) + 1;
      }
    }

    try {
      const messageId = await tg.sendDraft(row, sendOpts);
      await store.updateDraft(row.id, { telegram_message_id: messageId });
      stats.drafted++;
    } catch (e) {
      stats.errors.push(`Telegram: ${e.message}`);
    }
    await sleep(pauseMs);
  }

  if (stats.autoPublished > 0 && cfg.deployRepo && cfg.deployToken) {
    try {
      await deploy(cfg);
      stats.deploy = 'triggered';
    } catch (e) {
      stats.deploy = 'failed';
      stats.errors.push(`Deploy: ${e.message}`);
    }
  }

  const summary = [
    `🗞️ Daily run finished: ${stats.drafted} draft(s) sent, ${stats.skipped} skipped.`,
    cfg.autoPublish
      ? `Published automatically: ${stats.autoPublished}. Left unpublished: ${stats.held}${stats.held ? ` (${Object.entries(stats.heldReasons).map(([k, v]) => `${k}: ${v}`).join(', ')})` : ''}.${stats.deploy === 'triggered' ? ' Site rebuild started.' : ''}`
      : '',
    stats.failedFeeds.length ? `Feeds that failed: ${stats.failedFeeds.join('; ')}` : '',
    stats.errors.length ? `Errors: ${stats.errors.slice(0, 3).join('; ')}` : '',
    stats.drafted === 0 && stats.errors.length === 0 ? 'No new stories passed the filters.' : '',
  ].filter(Boolean).join('\n');
  await tg.sendText(summary.slice(0, 3500));

  log(JSON.stringify(stats));
  return stats;
}

async function main() {
  const cfg = loadConfig(process.env, 'collect');
  const store = new SupabaseStore(cfg.supabaseUrl, cfg.supabaseKey, { articlesTable: cfg.articlesTable });
  const tg = new Telegram(cfg.telegramToken, cfg.telegramChatId);
  await runCollect({ cfg, store, tg });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
