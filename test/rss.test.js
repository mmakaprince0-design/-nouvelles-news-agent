import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectFeeds, parseFeed } from '../src/rss.js';

const RSS = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>
  <title>Test</title>
  <item>
    <title><![CDATA[Nigeria pays more for loans &#8211; World Bank]]></title>
    <link>https://example.com/loans/</link>
    <description><![CDATA[<p>Nigeria paid 9.6% on new loans.</p> The post Nigeria pays more appeared first on Example.]]></description>
    <pubDate>Fri, 11 Dec 2026 07:30:00 +0000</pubDate>
  </item>
  <item>
    <title>Single without date</title>
    <link>https://example.com/nodate</link>
    <content:encoded><![CDATA[<div>Body text here</div>]]></content:encoded>
  </item>
</channel></rss>`;

const ATOM = `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <title>Atom story</title>
    <link rel="alternate" href="https://example.com/atom1"/>
    <link rel="edit" href="https://example.com/edit"/>
    <summary>Atom summary</summary>
    <updated>2026-12-11T09:00:00Z</updated>
  </entry>
</feed>`;

test('parses RSS items, CDATA, entities and missing dates', () => {
  const items = parseFeed(RSS, 'Example');
  assert.equal(items.length, 2);
  assert.equal(items[0].title, 'Nigeria pays more for loans – World Bank');
  assert.equal(items[0].url, 'https://example.com/loans/');
  assert.equal(items[0].excerpt, 'Nigeria paid 9.6% on new loans.');
  assert.equal(items[0].publishedAt.toISOString(), '2026-12-11T07:30:00.000Z');
  assert.equal(items[1].publishedAt, null);
  assert.equal(items[1].excerpt, 'Body text here');
});

test('parses a single-item feed and Atom', () => {
  const one = parseFeed('<rss><channel><item><title>Only</title><link>https://e.com/1</link></item></channel></rss>', 'E');
  assert.equal(one.length, 1);
  const atom = parseFeed(ATOM, 'Atom');
  assert.equal(atom[0].url, 'https://example.com/atom1');
  assert.equal(atom[0].publishedAt.toISOString(), '2026-12-11T09:00:00.000Z');
});

test('a broken feed does not stop the others', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('good')) return new Response(RSS, { status: 200 });
    if (url.includes('down')) return new Response('nope', { status: 503 });
    throw new Error('network error');
  };
  const { items, failed } = await collectFeeds(
    [
      { name: 'Good', url: 'https://good.test/feed' },
      { name: 'Down', url: 'https://down.test/feed' },
      { name: 'Dead', url: 'https://dead.test/feed' },
    ],
    fetchImpl,
  );
  assert.equal(items.length, 2);
  assert.equal(failed.length, 2);
  assert.match(failed[0], /Down: HTTP 503/);
});
