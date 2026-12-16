import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftArticle, parseDraftJson } from '../src/draft.js';

const item = {
  source: 'Punch',
  title: 'DBN unveils $275m facility to shield MSMEs from climate risks',
  excerpt:
    'The Development Bank of Nigeria has launched a $275m climate finance facility to help Nigerian MSMEs invest in renewable energy and climate-resilient operations.',
  publishedAt: new Date('2026-12-11T08:00:00Z'),
};

const GOOD = {
  keep: true,
  skip_reason: '',
  headline: 'Development bank opens $275m fund for small firms facing climate shocks',
  summary:
    'The Development Bank of Nigeria has introduced a new $275 million climate fund aimed at small and medium businesses, according to Punch. The money is meant to help firms adopt clean energy and build resilience against climate-related disruption. Details on eligibility and how to apply were not given in the report, so owners should wait for the bank to publish guidelines.',
  category: 'business',
  confidence: 'high',
};

const COPIED = {
  ...GOOD,
  summary:
    'The Development Bank of Nigeria has launched a $275m climate finance facility to help Nigerian MSMEs invest in renewable energy and climate-resilient operations, according to Punch, which reported the news on Friday morning to readers.',
};

function claudeFetch(replies, calls = []) {
  let i = 0;
  return async (url, opts) => {
    calls.push(JSON.parse(opts.body));
    const r = replies[Math.min(i++, replies.length - 1)];
    if (typeof r === 'number') return new Response('err', { status: r });
    return new Response(JSON.stringify({ content: [{ type: 'text', text: typeof r === 'string' ? r : JSON.stringify(r) }] }), { status: 200 });
  };
}
const opts = (fetchImpl) => ({ apiKey: 'k', model: 'claude-haiku-5-5', fetchImpl, retryDelayMs: 0 });

test('parseDraftJson tolerates text around the JSON', () => {
  assert.deepEqual(parseDraftJson('Here you go:\n{"keep": false, "skip_reason": "ad"}\nThanks'), { keep: false, skip_reason: 'ad' });
  assert.throws(() => parseDraftJson('no json'));
});

test('accepts a good original draft and normalises the category', async () => {
  const d = await draftArticle(item, opts(claudeFetch([GOOD])));
  assert.equal(d.keep, true);
  assert.equal(d.category, 'Business');
  assert.equal(d.confidence, 'high');
});

test('passes through skips with the reason', async () => {
  const d = await draftArticle(item, opts(claudeFetch([{ keep: false, skip_reason: 'advert' }])));
  assert.deepEqual(d, { keep: false, skipReason: 'advert' });
});

test('asks for a rewrite when the draft copies the source, then accepts the rewrite', async () => {
  const calls = [];
  const d = await draftArticle(item, opts(claudeFetch([COPIED, GOOD], calls)));
  assert.equal(d.keep, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].messages.length, 3);
});

test('skips when the rewrite still copies the source', async () => {
  const d = await draftArticle(item, opts(claudeFetch([COPIED, COPIED])));
  assert.deepEqual(d, { keep: false, skipReason: 'draft too close to source wording' });
});

test('rejects drafts that are too short', async () => {
  const d = await draftArticle(item, opts(claudeFetch([{ ...GOOD, summary: 'Too short to be useful.' }])));
  assert.equal(d.keep, false);
  assert.match(d.skipReason, /length/);
});

test('retries on 429 and then succeeds; throws on 401', async () => {
  const ok = await draftArticle(item, opts(claudeFetch([429, GOOD])));
  assert.equal(ok.keep, true);
  await assert.rejects(draftArticle(item, opts(claudeFetch([401]))), /Claude API 401/);
});
