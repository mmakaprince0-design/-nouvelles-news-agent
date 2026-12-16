import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SupabaseStore } from '../src/store.js';

function recorder(responseBody = [], status = 200) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, method: opts.method, headers: opts.headers, body: opts.body ? JSON.parse(opts.body) : undefined });
    return new Response(JSON.stringify(responseBody), { status });
  };
  return { calls, fetchImpl };
}

test('insertDraft uses on_conflict + ignore-duplicates and returns the row (or null)', async () => {
  const r = recorder([{ id: 7 }]);
  const store = new SupabaseStore('https://x.supabase.co/', 'svc', { fetchImpl: r.fetchImpl });
  const row = await store.insertDraft({ source_url: 'https://a.test/1' });
  assert.equal(row.id, 7);
  const c = r.calls[0];
  assert.equal(c.url, 'https://x.supabase.co/rest/v1/news_drafts?on_conflict=source_url');
  assert.equal(c.method, 'POST');
  assert.equal(c.headers.Prefer, 'resolution=ignore-duplicates,return=representation');
  assert.equal(c.headers.apikey, 'svc');
  assert.equal(c.headers.Authorization, 'Bearer svc');

  const dup = recorder([]);
  assert.equal(await new SupabaseStore('https://x.supabase.co', 'svc', { fetchImpl: dup.fetchImpl }).insertDraft({}), null);
});

test('claimDraft only matches the allowed statuses', async () => {
  const r = recorder([{ id: 3, status: 'approved' }]);
  const store = new SupabaseStore('https://x.supabase.co', 'svc', { fetchImpl: r.fetchImpl });
  const row = await store.claimDraft(3, 'approved', ['pending', 'failed']);
  assert.equal(row.status, 'approved');
  assert.equal(r.calls[0].url, 'https://x.supabase.co/rest/v1/news_drafts?id=eq.3&status=in.(pending,failed)');
  assert.equal(r.calls[0].method, 'PATCH');
  assert.equal(r.calls[0].body.status, 'approved');
});

test('recentDrafts, getDraftByMessage, insertArticle build the right requests', async () => {
  const r = recorder([]);
  const store = new SupabaseStore('https://x.supabase.co', 'svc', { fetchImpl: r.fetchImpl, articlesTable: 'articles' });
  await store.recentDrafts('2026-12-05T08:00:00.000Z');
  await store.getDraftByMessage(123);
  await store.insertArticle({ title: 't' });
  assert.match(r.calls[0].url, /news_drafts\?select=source_url,source_title&created_at=gte\.2026-12-05T08%3A00%3A00\.000Z/);
  assert.match(r.calls[1].url, /telegram_message_id=eq\.123/);
  assert.equal(r.calls[2].url, 'https://x.supabase.co/rest/v1/articles');
  assert.equal(r.calls[2].headers.Prefer, 'return=minimal');
});

test('errors never include the key and show the status', async () => {
  const r = recorder({ message: 'permission denied' }, 401);
  const store = new SupabaseStore('https://x.supabase.co', 'super-secret-key', { fetchImpl: r.fetchImpl });
  await assert.rejects(store.getDraftByMessage(1), (e) => /401/.test(e.message) && !e.message.includes('super-secret-key'));
});
