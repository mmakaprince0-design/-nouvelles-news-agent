import { hash8, slugify } from './util.js';
/** First paragraph, trimmed to about 40 words, used as the short blurb on cards. */
export function shortBlurb(text) {
  const first = String(text || '').split(/\n{2,}/)[0].trim();
  const words = first.split(/\s+/);
  return words.length <= 42 ? first : `${words.slice(0, 40).join(' ')}…`;
}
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
       summary: shortBlurb(draft.summary),
    content: draft.summary,
    author: cfg.byline,
    source_name: draft.source_name,
    source_url: draft.source_url,
    image_url: draft.image_url || null,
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
