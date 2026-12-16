import { isSimilarTitle } from '../util.js';

const WEIGHTS = { google: 0.5, planner: 0.3, bing: 0.2 };

const norm = (v, max) => (v > 0 && max > 0 ? Math.log10(v + 1) / Math.log10(max + 1) : 0);

/** Keeps the entry with the most searches when two trending terms are the same story. */
export function mergeSimilar(topics) {
  const kept = [];
  for (const t of topics) {
    const dup = kept.find((k) => k.term.toLowerCase() === t.term.toLowerCase() || isSimilarTitle(k.term, t.term, 0.6));
    if (!dup) {
      kept.push({ ...t, news: [...(t.news || [])] });
      continue;
    }
    if ((t.googleTraffic ?? 0) > (dup.googleTraffic ?? 0)) {
      dup.term = t.term;
      dup.googleTraffic = t.googleTraffic;
    }
    for (const n of t.news || []) if (!dup.news.some((x) => x.url === n.url)) dup.news.push(n);
  }
  return kept;
}

/**
 * Scores each topic from 0 to 1 using whichever numbers it has (log scale, so one huge number
 * doesn't flatten everything). A topic is not penalised for a source that has no data for it.
 */
export function scoreTopics(topics) {
  const metric = { google: 'googleTraffic', planner: 'plannerVolume', bing: 'bingWeekly' };
  const max = {};
  for (const [k, field] of Object.entries(metric)) {
    max[k] = Math.max(0, ...topics.map((t) => (typeof t[field] === 'number' ? t[field] : 0)));
  }

  const scored = topics.map((t, i) => {
    let sum = 0;
    let weight = 0;
    for (const [k, field] of Object.entries(metric)) {
      if (typeof t[field] === 'number') {
        sum += WEIGHTS[k] * norm(t[field], max[k]);
        weight += WEIGHTS[k];
      }
    }
    return { ...t, score: weight ? Math.round((sum / weight) * 1000) / 1000 : 0, _order: i };
  });

  scored.sort((a, b) => b.score - a.score || a._order - b._order);
  return scored.map(({ _order, ...t }, i) => ({ ...t, rank: i + 1 }));
}
