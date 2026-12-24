import { CATEGORIES } from './config.js';
import { jaccard, longestSharedRun, sleep, wordCount } from './util.js';

const SYSTEM = `You are an editor's assistant for Nouvelles News, a Nigerian news website.
You receive a raw LEAD (a headline and short excerpt from another outlet or an X post).
Turn it into a short ORIGINAL draft that a human editor will review before anything is published.

Rules:
- Use ONLY facts stated in the lead. Never invent names, numbers, dates, places or quotes.
- Write in your own words. Do not reuse sentences or long phrases from the lead (never more than 4 words in a row).
- Do not use direct quotations unless they are short and clearly attributed.
- Credit the source in the text, for example "according to Punch".
- Neutral, factual tone. No hype, no opinion.
- Summary: 45 to 90 words. The key fact comes first.
- Headline: under 85 characters and clearly different from the source headline.
- category must be exactly one of: ${CATEGORIES.join(', ')}.
- confidence is "high", "medium" or "low": how well the lead supports the draft.
- Set keep to false (with a short skip_reason) for: adverts or sponsored posts, listicles, spam, pirated or adult content, personal opinion or gossip with no verifiable facts, items with too little information, and anything with no clear relevance to Nigeria or Nigerians.

Reply with ONLY one JSON object, no markdown:
{"keep": true, "skip_reason": "", "headline": "", "summary": "", "category": "", "confidence": ""}`;

export function buildUserPrompt(item) {
  return [
    `Source: ${item.source}`,
    `Source headline: ${item.title}`,
    `Excerpt: ${item.excerpt || '(none)'}`,
    `Published: ${item.publishedAt ? item.publishedAt.toISOString() : 'unknown'}`,
  ].join('\n');
}

export function parseDraftJson(raw = '') {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('No JSON in model reply');
  return JSON.parse(raw.slice(start, end + 1));
}

function normalizeCategory(c = '') {
  const found = CATEGORIES.find((x) => x.toLowerCase() === String(c).trim().toLowerCase());
  return found || null;
}

async function callClaude(messages, { apiKey, model, fetchImpl, retries = 2, retryDelayMs = 1500 }) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({ model, max_tokens: 1500, system: SYSTEM, messages }),
      signal: AbortSignal.timeout(60000),
    });
    if (res.ok) {
      const data = await res.json();
      const text = (data.content || []).map((b) => b.text || '').join('');
      let valid = true;
      try {
        parseDraftJson(text);
      } catch {
        valid = false;
      }
      if (!valid) {
        // empty or cut-off reply: ask again before giving up
        if (attempt < retries) {
          await sleep(retryDelayMs);
          continue;
        }
        const why = data.stop_reason ? ` (stop: ${data.stop_reason})` : '';
        throw new Error(`Unreadable model reply${why}: ${text.slice(0, 80).replace(/\s+/g, ' ')}`);
      }
      return text;
    }
    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && attempt < retries) {
      await sleep(retryDelayMs * (attempt + 1));
      continue;
    }
    const body = await res.text().catch(() => '');
    throw new Error(`Claude API ${res.status}: ${body.slice(0, 200)}`);
  }
}

function tooClose(draft, item) {
  const source = `${item.title}. ${item.excerpt}`;
  return {
    summary: longestSharedRun(draft.summary, source),
    headline: longestSharedRun(draft.headline, item.title),
  };
}

/**
 * Returns { keep, skipReason, headline, summary, category, confidence }.
 * Rejects drafts that reuse the source's wording (tries once to get a rewrite).
 */
export async function draftArticle(item, { apiKey, model, fetchImpl = globalThis.fetch, retryDelayMs = 1500 }) {
  const opts = { apiKey, model, fetchImpl, retryDelayMs };
  const messages = [{ role: 'user', content: buildUserPrompt(item) }];

  let reply = await callClaude(messages, opts);
  let d = parseDraftJson(reply);

  const check = (draft) => {
    const run = tooClose(draft, item);
    return run.summary >= 8 || run.headline >= 6 ? run : null;
  };

  if (d.keep && check(d)) {
    messages.push({ role: 'assistant', content: reply });
    messages.push({
      role: 'user',
      content:
        'Your draft reuses too many consecutive words from the source. Rewrite the headline and summary completely in different words, keeping only the facts. Reply with the same JSON format.',
    });
    reply = await callClaude(messages, opts);
    d = parseDraftJson(reply);
    if (d.keep && check(d)) {
      return { keep: false, skipReason: 'draft too close to source wording' };
    }
  }

  if (!d.keep) {
    return { keep: false, skipReason: String(d.skip_reason || 'not suitable').slice(0, 200) };
  }

  const headline = String(d.headline || '').trim();
  const summary = String(d.summary || '').trim();
  const words = wordCount(summary);
  if (!headline || headline.length > 140 || words < 25 || words > 150) {
    return { keep: false, skipReason: 'draft failed length checks' };
  }
  if (jaccard(headline, item.title) > 0.85) {
    return { keep: false, skipReason: 'headline identical to source' };
  }

  return {
    keep: true,
    headline,
    summary,
    category: normalizeCategory(d.category) || 'Business',
    confidence: ['high', 'medium', 'low'].includes(d.confidence) ? d.confidence : 'medium',
  };
}
