import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.js';
import { triggerDeploy as defaultDeploy } from './deploy.js';
import { publishDraft } from './publish.js';
import { SupabaseStore } from './store.js';
import { Telegram, formatCard, parseEdit } from './telegram.js';

const HELP =
  'I send you draft stories each morning. Tap Approve to publish or Reject to discard. ' +
  'To change a draft, reply to its message with lines like:\ntitle: New headline\nsummary: New text\ncategory: Politics';

async function handleCallback({ cq, cfg, store, tg, stats }) {
  if (String(cq.message?.chat?.id) !== cfg.telegramChatId) {
    await tg.answerCallback(cq.id, 'Not allowed').catch(() => {});
    return;
  }
  const [action, idStr] = String(cq.data || '').split(':');
  const id = Number(idStr);
  if (!['a', 'r'].includes(action) || !Number.isInteger(id)) {
    await tg.answerCallback(cq.id, 'Unknown action');
    return;
  }
  if (action === 'u') {
    const row = await store.claimDraft(id, 'rejected', ['published']);
    if (!row) {
      await tg.answerCallback(cq.id, 'Already handled');
      return;
    }
    try {
      await store.deleteArticle(cfg.articleColumns.slug || 'slug', row.article_slug);
    } catch (e) {
      await store.updateDraft(id, { status: 'published' }).catch(() => {});
      await tg.answerCallback(cq.id, 'Could not unpublish');
      throw e;
    }
    stats.unpublished++;
    await tg.editCard(cq.message.message_id, formatCard(row, '↩️ Unpublished. The site updates after the next deploy.'), false, id);
    await tg.answerCallback(cq.id, 'Unpublished');
    return;
  }
  if (action === 'r') {
    const row = await store.claimDraft(id, 'rejected', ['pending', 'failed']);
    if (!row) {
      await tg.answerCallback(cq.id, 'Already handled');
      return;
    }
    stats.rejected++;
    await tg.editCard(cq.message.message_id, formatCard(row, '❌ Rejected'), false, id);
    await tg.answerCallback(cq.id, 'Rejected');
    return;
  }

  const row = await store.claimDraft(id, 'approved', ['pending', 'failed']);
  if (!row) {
    await tg.answerCallback(cq.id, 'Already handled');
    return;
  }
  const result = await publishDraft(row, store, cfg);
  if (result.ok) {
    stats.approved++;
    await tg.editCard(cq.message.message_id, formatCard(row, '✅ Published. The site updates after the next deploy.'), false, id);
    await tg.answerCallback(cq.id, 'Published');
  } else {
    stats.failed++;
    await tg.editCard(cq.message.message_id, formatCard(row, `⚠️ Publish failed: ${result.error}\nTap Approve to retry.`), true, id);
    await tg.answerCallback(cq.id, 'Publish failed');
  }
}

async function handleMessage({ m, cfg, store, tg, stats }) {
  if (String(m.chat?.id) !== cfg.telegramChatId) return;
  const text = m.text || '';

  if (m.reply_to_message && text) {
    const draft = await store.getDraftByMessage(m.reply_to_message.message_id);
    if (!draft) {
      await tg.sendText('I can only edit draft cards. Reply to one of the draft messages.');
      return;
    }
    if (!['pending', 'failed'].includes(draft.status)) {
      await tg.sendText(`Draft #${draft.id} is already ${draft.status}, so it can't be edited.`);
      return;
    }
    const edits = parseEdit(text);
    if (edits.error) {
      await tg.sendText(edits.error);
      return;
    }
    if (!Object.keys(edits).length) {
      await tg.sendText('Nothing to change. Start a line with title:, summary: or category:');
      return;
    }
    const updated = await store.updateDraft(draft.id, edits);
    await tg.editCard(draft.telegram_message_id, formatCard(updated), true, draft.id);
    stats.edited++;
    return;
  }

  if (text.startsWith('/start') || text.startsWith('/help')) await tg.sendText(HELP);
}

export async function runReview({ cfg, store, tg, deploy = defaultDeploy, log = console.log }) {
  const stats = { updates: 0, approved: 0, rejected: 0, unpublished: 0, edited: 0, failed: 0, deploy: 'not configured', errors: [] };
  const updates = await tg.getUpdates();
  stats.updates = updates.length;

  for (const u of updates) {
    try {
      if (u.callback_query) await handleCallback({ cq: u.callback_query, cfg, store, tg, stats });
      else if (u.message) await handleMessage({ m: u.message, cfg, store, tg, stats });
    } catch (e) {
      stats.errors.push(e.message);
      log(`Error handling update ${u.update_id}: ${e.message}`);
    }
  }

  if (updates.length) await tg.confirmUpdates(Math.max(...updates.map((u) => u.update_id)));

  if ((stats.approved > 0 || stats.unpublished > 0) && cfg.deployRepo && cfg.deployToken) {
    try {
      await deploy(cfg);
      stats.deploy = 'triggered';
    } catch (e) {
      stats.deploy = 'failed';
      stats.errors.push(e.message);
      await tg.sendText(`⚠️ Articles were saved but the site rebuild could not be triggered: ${e.message}`).catch(() => {});
    }
  }

  log(JSON.stringify(stats));
  return stats;
}

async function main() {
  const cfg = loadConfig(process.env, 'review');
  const store = new SupabaseStore(cfg.supabaseUrl, cfg.supabaseKey, { articlesTable: cfg.articlesTable });
  const tg = new Telegram(cfg.telegramToken, cfg.telegramChatId);
  await runReview({ cfg, store, tg });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
