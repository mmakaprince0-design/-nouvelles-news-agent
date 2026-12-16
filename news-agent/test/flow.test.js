import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { runCollect } from '../src/collect.js';
import { runReview } from '../src/review.js';
import { MemoryStore } from '../src/store.js';
import { Telegram } from '../src/telegram.js';

const CHAT = '111';
const NOW = new Date('2026-12-12T08:00:00Z');

const ENV = {
  SUPABASE_URL: 'https://x.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
  ANTHROPIC_API_KEY: 'ak',
  TELEGRAM_BOT_TOKEN: '123:ABC',
  TELEGRAM_CHAT_ID: CHAT,
  FEEDS_JSON: JSON.stringify([
    { name: 'Punch', url: 'https://punch.test/feed' },
    { name: 'Vanguard', url: 'https://vanguard.test/feed' },
  ]),
};

const rss = (items) =>
  `<rss version="2.0"><channel>${items
    .map(
      (i) =>
        `<item><title>${i.title}</title><link>${i.url}</link><description>${i.desc || 'Short excerpt about the story.'}</description><pubDate>${i.date || 'Sat, 12 Dec 2026 06:00:00 +0000'}</pubDate></item>`,
    )
    .join('')}</channel></rss>`;

const PUNCH = rss([
  { title: 'Senate passes electoral amendment bill', url: 'https://punch.test/senate?utm_source=x' },
  { title: 'Rangers extend NPFL lead after Sunday win', url: 'https://punch.test/rangers' },
  { title: 'Lagos rail project gets new completion date', url: 'https://punch.test/rail' },
  { title: 'Movement Of A Nearby Mountain 2019 1080p WEB-DL x264-ZTR', url: 'https://punch.test/spam' },
  { title: 'Buy cheap data bundles today only', url: 'https://punch.test/ad' },
]);

function goodDraft(key) {
  return {
    keep: true,
    skip_reason: '',
    headline: `What to know about ${key}`,
    summary: `Officials and local observers reported developments concerning ${key} on Friday, and further details are expected over the coming days as authorities respond. Readers are advised to follow official channels for verified updates and any changes to the situation.`,
    category: key === 'rangers' ? 'Sports' : 'Politics',
    confidence: 'high',
  };
}

function makeNetwork() {
  const tg = { cards: [], texts: [], edits: [], answers: [], queue: [], nextMsg: 100, confirmed: [] };
  const claudeCalls = [];
  let updateId = 1000;

  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status });

  const fetchImpl = async (url, opts = {}) => {
    const u = String(url);

    if (u.startsWith('https://api.telegram.org/bot123:ABC/')) {
      const method = u.split('/').pop();
      const body = JSON.parse(opts.body);
      if (method === 'getChat') return json({ ok: true, result: { id: Number(CHAT) } });
      if (method === 'sendMessage') {
        const message_id = tg.nextMsg++;
        (body.reply_markup ? tg.cards : tg.texts).push({ message_id, ...body });
        return json({ ok: true, result: { message_id } });
      }
      if (method === 'getUpdates') {
        if (body.offset !== undefined) {
          tg.confirmed.push(body.offset);
          tg.queue = tg.queue.filter((x) => x.update_id >= body.offset);
          return json({ ok: true, result: [] });
        }
        return json({ ok: true, result: [...tg.queue] });
      }
      if (method === 'editMessageText') {
        tg.edits.push(body);
        return json({ ok: true, result: true });
      }
      if (method === 'answerCallbackQuery') {
        tg.answers.push(body.text);
        return json({ ok: true, result: true });
      }
      return json({ ok: false, description: 'unknown method' }, 400);
    }

    if (u.startsWith('https://api.anthropic.com/')) {
      const body = JSON.parse(opts.body);
      const prompt = body.messages[0].content;
      claudeCalls.push(prompt);
      if (prompt.includes('Buy cheap data')) {
        return json({ content: [{ type: 'text', text: JSON.stringify({ keep: false, skip_reason: 'advert' }) }] });
      }
      const key = prompt.includes('Rangers') ? 'rangers' : prompt.includes('Senate') ? 'senate' : 'rail';
      return json({ content: [{ type: 'text', text: JSON.stringify(goodDraft(key)) }] });
    }

    if (u === 'https://punch.test/feed') return new Response(PUNCH, { status: 200 });
    if (u === 'https://vanguard.test/feed') return new Response('down', { status: 500 });
    throw new Error(`unexpected request to ${u}`);
  };

  const cb = (data, chat = CHAT, message_id = 0) => ({
    update_id: updateId++,
    callback_query: { id: `cb${updateId}`, from: { id: Number(chat) }, message: { message_id, chat: { id: Number(chat) } }, data },
  });
  const reply = (text, toMessageId) => ({
    update_id: updateId++,
    message: { message_id: 900 + updateId, chat: { id: Number(CHAT) }, text, reply_to_message: { message_id: toMessageId } },
  });

  return { fetchImpl, tg, claudeCalls, cb, reply };
}

test('daily run: filters junk, drafts, sends cards, and does not repeat itself', async () => {
  const net = makeNetwork();
  const cfg = loadConfig(ENV, 'collect');
  const store = new MemoryStore();
  const tg = new Telegram(cfg.telegramToken, cfg.telegramChatId, net.fetchImpl);

  const stats = await runCollect({ cfg, store, tg, fetchImpl: net.fetchImpl, now: NOW, log: () => {}, pauseMs: 0 });

  assert.equal(stats.drafted, 3);
  assert.equal(stats.skipped, 1);
  assert.equal(net.claudeCalls.length, 4, 'the spam item must never reach Claude');
  assert.equal(net.tg.cards.length, 3);
  assert.match(net.tg.cards[0].text, /Approve|Draft #1/);
  assert.equal(net.tg.cards[0].reply_markup.inline_keyboard[0][0].callback_data, 'a:1');
  assert.match(net.tg.texts.at(-1).text, /3 draft\(s\) sent, 1 skipped/);
  assert.match(net.tg.texts.at(-1).text, /Vanguard: HTTP 500/);
  assert.equal(store.drafts.filter((d) => d.status === 'pending').length, 3);
  assert.ok(store.drafts.every((d) => !d.source_url.includes('utm_')));

  // second run on the same day: nothing new, Claude not called again
  const before = net.claudeCalls.length;
  const again = await runCollect({ cfg, store, tg, fetchImpl: net.fetchImpl, now: NOW, log: () => {}, pauseMs: 0 });
  assert.equal(again.drafted, 0);
  assert.equal(net.claudeCalls.length, before);
});

test('review: approve, double-click, reject, wrong chat, edit, retry after failure, deploy trigger', async () => {
  const net = makeNetwork();
  const cfg = loadConfig({ ...ENV, SITE_REPO: 'me/site', SITE_REPO_TOKEN: 'ghp_x' }, 'collect');
  const store = new MemoryStore();
  const tg = new Telegram(cfg.telegramToken, cfg.telegramChatId, net.fetchImpl);
  await runCollect({ cfg, store, tg, fetchImpl: net.fetchImpl, now: NOW, log: () => {}, pauseMs: 0 });

  const [senate, rangers, rail] = [...store.drafts].sort((a, b) => a.id - b.id);
  const byTitle = (needle) => store.drafts.find((d) => d.source_title.includes(needle));
  const A = byTitle('Senate');
  const B = byTitle('Rangers');
  const E = byTitle('Lagos rail');
  assert.ok(senate && rangers && rail);

  let deployCalls = 0;
  const deploy = async () => {
    deployCalls++;
  };
  const rcfg = loadConfig({ ...ENV, SITE_REPO: 'me/site', SITE_REPO_TOKEN: 'ghp_x' }, 'review');

  net.tg.queue.push(
    net.cb(`a:${A.id}`, CHAT, A.telegram_message_id),
    net.cb(`a:${A.id}`, CHAT, A.telegram_message_id), // double tap
    net.cb(`r:${B.id}`, CHAT, B.telegram_message_id),
    net.cb(`a:${E.id}`, '999', E.telegram_message_id), // someone else's chat
    net.reply('title: Lagos rail gets a new date\ncategory: Business', E.telegram_message_id),
  );
  const s1 = await runReview({ cfg: rcfg, store, tg, deploy, log: () => {} });

  assert.equal(s1.approved, 1);
  assert.equal(s1.rejected, 1);
  assert.equal(s1.edited, 1);
  assert.equal(deployCalls, 1);
  assert.equal(s1.deploy, 'triggered');
  assert.equal(store.articles.length, 1);
  assert.equal(store.drafts.find((d) => d.id === A.id).status, 'published');
  assert.equal(store.drafts.find((d) => d.id === B.id).status, 'rejected');
  assert.equal(store.drafts.find((d) => d.id === E.id).status, 'pending', "other chats can't approve");
  assert.equal(store.drafts.find((d) => d.id === E.id).headline, 'Lagos rail gets a new date');
  assert.equal(store.drafts.find((d) => d.id === E.id).category, 'Business');
  assert.ok(net.tg.answers.includes('Already handled'));
  assert.ok(net.tg.answers.includes('Not allowed'));
  assert.equal(net.tg.queue.length, 0, 'handled updates are confirmed with Telegram');

  const art = store.articles[0];
  assert.deepEqual(Object.keys(art).sort(), ['author', 'category', 'content', 'excerpt', 'published_at', 'slug', 'source_url', 'title']);
  assert.match(art.slug, /^what-to-know-about-senate-[0-9a-f]{8}$/);
  assert.equal(art.author, 'Nouvelles News Desk');
  assert.ok(art.content.includes('Source: Punch'));

  // publish fails once, buttons stay, retry works
  const realInsert = store.insertArticle.bind(store);
  let failNext = true;
  store.insertArticle = async (row) => {
    if (failNext) {
      failNext = false;
      throw new Error('column "excerpt" does not exist');
    }
    return realInsert(row);
  };
  net.tg.queue.push(net.cb(`a:${E.id}`, CHAT, E.telegram_message_id));
  const s2 = await runReview({ cfg: rcfg, store, tg, deploy, log: () => {} });
  assert.equal(s2.failed, 1);
  assert.equal(s2.approved, 0);
  assert.equal(deployCalls, 1, 'no deploy when nothing was published');
  assert.equal(store.drafts.find((d) => d.id === E.id).status, 'failed');
  // the card is sent in Telegram HTML mode, so quotes are escaped
  assert.match(net.tg.edits.at(-1).text, /Publish failed: column &quot;excerpt&quot; does not exist/);
  assert.equal(net.tg.edits.at(-1).reply_markup.inline_keyboard.length, 1, 'Approve button is kept for a retry');

  net.tg.queue.push(net.cb(`a:${E.id}`, CHAT, E.telegram_message_id));
  const s3 = await runReview({ cfg: rcfg, store, tg, deploy, log: () => {} });
  assert.equal(s3.approved, 1);
  assert.equal(deployCalls, 2);
  assert.equal(store.articles.length, 2);
  assert.match(store.articles[1].slug, /^lagos-rail-gets-a-new-date-[0-9a-f]{8}$/); // uses the edited headline
  assert.equal(store.articles[1].title, 'Lagos rail gets a new date');
  assert.equal(store.articles[1].category, 'Business');

  // nothing waiting: nothing happens
  const s4 = await runReview({ cfg: rcfg, store, tg, deploy, log: () => {} });
  assert.equal(s4.updates, 0);
});

test('custom column mapping is honoured', async () => {
  const cfg = loadConfig(
    {
      ...ENV,
      ARTICLE_COLUMNS: JSON.stringify({ title: 'headline', slug: 'slug', summary: 'summary', category: 'section', published_at: 'created_at' }),
      ARTICLE_EXTRA: JSON.stringify({ status: 'published' }),
    },
    'review',
  );
  const { buildArticleRow } = await import('../src/publish.js');
  const { row } = buildArticleRow(
    { headline: 'Test headline', summary: 'Sum', category: 'Politics', source_name: 'Punch', source_url: 'https://p.test/a' },
    cfg,
    NOW,
  );
  assert.deepEqual(Object.keys(row).sort(), ['created_at', 'headline', 'section', 'slug', 'status', 'summary']);
  assert.equal(row.status, 'published');
});

test('config reports missing variables clearly', () => {
  assert.throws(() => loadConfig({}, 'collect'), /Missing environment variable\(s\): SUPABASE_URL/);
  assert.doesNotThrow(() => loadConfig({ ...ENV, ANTHROPIC_API_KEY: '' }, 'review'));
});
