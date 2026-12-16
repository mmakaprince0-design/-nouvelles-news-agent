import { hash8, slugify } from './util.js';

/**
 * Builds the row for YOUR articles table from an approved draft.
 * Column names come from cfg.articleColumns (see config.js).
 */
export function buildArticleRow(draft, cfg, now = new Date()) {
  const base = slugify(draft.headline).slice(0, 70).replace(/-+$/, '');
  const slug = `${base}-${hash8(draft.source_url)}`;
  const values = {
    title: draft.headline,
    slug,
    category: draft.category,
    summary: draft.summary,
    content: `${draft.summary}\n\nSource: ${draft.source_name} (${draft.source_url})`,
    author: cfg.byline,
    source_name: draft.source_name,
    source_url: draft.source_url,
    published_at: now.toISOString(),
  };
  const row = {};
  for (const [key, column] of Object.entries(cfg.articleColumns)) {
    if (column && key in values) row[column] = values[key];
  }
  return { slug, row: { ...row, ...cfg.articleExtra } };
}

/** Publishes an approved draft. Never throws; returns { ok, slug } or { ok:false, error }. */
export async function publishDraft(draft, store, cfg, now = new Date()) {
  try {
    const { slug, row } = buildArticleRow(draft, cfg, now);
    await store.insertArticle(row);
    await store.updateDraft(draft.id, { status: 'published', article_slug: slug, error: null });
    return { ok: true, slug };
  } catch (e) {
    const error = String(e.message || e).slice(0, 300);
    await store.updateDraft(draft.id, { status: 'failed', error }).catch(() => {});
    return { ok: false, error };
  }
}
