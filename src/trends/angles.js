import { CATEGORIES } from '../config.js';
import { claudeJson } from '../claude.js';

const SYSTEM = `You help the editor of Nouvelles News, a Nigerian news website, decide what to cover.
You get a list of TRENDING SEARCH TOPICS. For each one you see the search term, rough search numbers,
and the headlines of news articles that Google lists for it (these headlines are your ONLY source of facts).

For each topic decide:
- cover: true if it is worth a story for Nigerian readers, false for adult content, pure gossip, or nothing newsworthy.
- intent: one sentence on what people searching this most likely want to know. Base it only on the headlines.
  If the headlines do not make clear why it is trending, write "Unclear: needs checking".
- angle: a suggested headline for an ORIGINAL story, under 85 characters, in your own words. Do not copy a listed headline.
- category: exactly one of ${CATEGORIES.join(', ')}.
- keywords: up to 3 related search phrases worth using in the story.

Never invent facts, names, scores or numbers. Reply with ONLY JSON:
{"topics":[{"term":"","cover":true,"intent":"","angle":"","category":"","keywords":[""]}]}`;

function describe(t, i) {
  const traffic = t.googleTraffic ? `${t.googleTraffic}+ Google searches` : 'unknown search volume';
  const heads = (t.news || [])
    .slice(0, 3)
    .map((n) => `   - ${n.title}${n.source ? ` (${n.source})` : ''}`)
    .join('\n');
  return `${i + 1}. "${t.term}" (${traffic})\n${heads || '   - (no headlines listed)'}`;
}

/** Returns Map(lowercase term -> angle). Never throws: if Claude fails the digest is sent without angles. */
export async function suggestAngles(topics, { apiKey, model, fetchImpl }) {
  const out = new Map();
  if (!topics.length) return { angles: out };
  try {
    const reply = await claudeJson({
      system: SYSTEM,
      user: topics.map(describe).join('\n\n'),
      apiKey,
      model,
      fetchImpl,
      maxTokens: 400 + topics.length * 220,
    });
    for (const a of reply.topics || []) {
      if (!a || typeof a.term !== 'string') continue;
      out.set(a.term.trim().toLowerCase(), {
        cover: a.cover !== false,
        intent: String(a.intent || '').slice(0, 220),
        angle: String(a.angle || '').slice(0, 140),
        category: CATEGORIES.find((c) => c.toLowerCase() === String(a.category || '').toLowerCase()) || null,
        keywords: (Array.isArray(a.keywords) ? a.keywords : []).map(String).slice(0, 3),
      });
    }
    return { angles: out };
  } catch (e) {
    return { angles: out, error: e.message };
  }
}
