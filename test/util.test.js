import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSimilarTitle, isSpam, longestSharedRun, normalizeUrl, slugify, stripHtml } from '../src/util.js';
import { parseEdit } from '../src/telegram.js';
import { prepareItems } from '../src/collect.js';

test('stripHtml removes tags, entities and WordPress boilerplate', () => {
  const s = stripHtml('<p>Naira &amp; dollar&nbsp;rise</p> The post Naira rises appeared first on Punch Newspapers.');
  assert.equal(s, 'Naira & dollar rise');
});

test('normalizeUrl strips tracking params, hash and trailing slash', () => {
  assert.equal(
    normalizeUrl('https://Punchng.com/story-one/?utm_source=x&id=5#comments'),
    'https://punchng.com/story-one?id=5',
  );
  assert.equal(normalizeUrl('https://punchng.com/'), 'https://punchng.com/');
});

test('similar titles are detected, different ones are not', () => {
  assert.ok(isSimilarTitle('DBN unveils $275m facility to shield MSMEs from climate risks', 'DBN unveils $275m climate finance fund for MSMEs'));
  assert.ok(!isSimilarTitle('Rangers extend NPFL lead', 'Ayra Starr to perform at Coachella 2027'));
  assert.ok(!isSimilarTitle('Senate passes new electoral amendment bill', 'Tinubu signs electoral amendment bill'));
});

test('slugify', () => {
  assert.equal(slugify("Nigeria's  upcoming election — AI & disinformation!"), 'nigeria-s-upcoming-election-ai-disinformation');
});

test('longestSharedRun measures copied wording', () => {
  const a = 'The Central Bank of Nigeria Deputy Governor will lead dignitaries to the grand finale';
  const b = 'Dr Sani will lead dignitaries to the grand finale of the tournament in Lagos';
  assert.equal(longestSharedRun(a, b), 7); // "will lead dignitaries to the grand finale"
});

test('isSpam catches the pirated-release title and emails in titles', () => {
  assert.ok(isSpam('Movements Of A Nearby Mountain 2019 1080p WEB-DL x264-ZTR'));
  assert.ok(isSpam('Great post by saamaan1@yahoo.com'));
  assert.ok(!isSpam('Nigeria needs 700,000 houses annually to tackle 28m deficit'));
});

test('parseEdit reads title, multi-line summary and validates category', () => {
  assert.deepEqual(parseEdit('title: New headline\nsummary: Line one\nline two\ncategory: politics'), {
    headline: 'New headline',
    summary: 'Line one line two',
    category: 'Politics',
  });
  assert.match(parseEdit('category: Weather').error, /Category must be one of/);
  assert.deepEqual(parseEdit('hello there'), {});
});

test('prepareItems filters old, spam, duplicate and over-cap leads', () => {
  const now = new Date('2026-12-12T08:00:00Z');
  const h = (n) => new Date(now.getTime() - n * 3600 * 1000);
  const mk = (source, title, url, hoursAgo) => ({ source, title, url, excerpt: 'x', publishedAt: hoursAgo == null ? null : h(hoursAgo) });
  const items = [
    mk('Punch', 'Senate passes the new electoral amendment bill', 'https://p.com/a?utm_source=tw', 2),
    mk('Vanguard', 'Senate passes new electoral amendment bill', 'https://v.com/a', 3), // near-duplicate title
    mk('Punch', 'Old story from last week', 'https://p.com/old', 100),
    mk('Punch', 'Movie 2019 1080p WEB-DL x264-ZTR', 'https://p.com/spam', 1),
    mk('Punch', 'Rangers extend NPFL lead', 'https://p.com/rangers', 4),
    mk('Punch', 'Lagos rail project gets new date', 'https://p.com/rail', 5),
    mk('Punch', 'Oil output rises in November', 'https://p.com/oil', 6),
    mk('Vanguard', 'Tomato prices fall in Kano markets', 'https://v.com/tomato', null),
    { source: 'Punch', title: '', url: 'https://p.com/empty', excerpt: '', publishedAt: h(1) },
  ];
  const out = prepareItems(items, { now, maxAgeHours: 36, maxPerSource: 2 });
  assert.deepEqual(out.map((i) => i.url), ['https://p.com/a', 'https://p.com/rangers', 'https://v.com/tomato']);
});
