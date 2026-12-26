// Storage layer. SupabaseStore talks to Supabase's REST API (PostgREST) with the service-role key.
// MemoryStore has the same methods and is used by the tests and for dry runs.

export class SupabaseStore {
  constructor(url, key, { fetchImpl = globalThis.fetch, articlesTable = 'articles' } = {}) {
    this.url = url.replace(/\/+$/, '');
    this.key = key;
    this.fetchImpl = fetchImpl;
    this.articlesTable = articlesTable;
  }

  async rest(path, { method = 'GET', body, prefer } = {}) {
    const headers = {
      apikey: this.key,
      Authorization: `Bearer ${this.key}`,
      'Content-Type': 'application/json',
    };
    if (prefer) headers.Prefer = prefer;
    const f = this.fetchImpl;
    const res = await f(`${this.url}/rest/v1/${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    const raw = await res.text();
    if (!res.ok) {
      throw new Error(`Supabase ${method} ${path.split('?')[0]} failed (${res.status}): ${raw.slice(0, 300)}`);
    }
    return raw ? JSON.parse(raw) : null;
  }

  /** Inserts a draft. Returns the row, or null if that source_url was already stored. */
   async insertDraft(draft) {
    const send = (body) =>
      this.rest('news_drafts?on_conflict=source_url', {
        method: 'POST',
        body,
        prefer: 'resolution=ignore-duplicates,return=representation',
      });
    let rows;
    try {
      rows = await send(draft);
    } catch (e) {
      if (!/image_url/.test(e.message) || !('image_url' in draft)) throw e;
      const { image_url, ...rest } = draft;
      rows = await send(rest);
    }
    return rows?.[0] || null;
  }

  async recentDrafts(sinceIso) {
    const q = `news_drafts?select=source_url,source_title&created_at=gte.${encodeURIComponent(sinceIso)}&limit=5000`;
    return (await this.rest(q)) || [];
  }

  async getDraftByMessage(messageId) {
    const rows = await this.rest(`news_drafts?telegram_message_id=eq.${Number(messageId)}&select=*&limit=1`);
    return rows?.[0] || null;
  }

  async updateDraft(id, patch) {
    const rows = await this.rest(`news_drafts?id=eq.${Number(id)}`, {
      method: 'PATCH',
      body: patch,
      prefer: 'return=representation',
    });
    return rows?.[0] || null;
  }

  /** Atomically moves a draft to a new status only if it is currently in one of fromStatuses. */
  async claimDraft(id, toStatus, fromStatuses = ['pending']) {
    const list = fromStatuses.join(',');
    const rows = await this.rest(`news_drafts?id=eq.${Number(id)}&status=in.(${list})`, {
      method: 'PATCH',
      body: { status: toStatus, decided_at: new Date().toISOString() },
      prefer: 'return=representation',
    });
    return rows?.[0] || null;
  }

  async upsertTrendTopics(rows) {
    if (!rows.length) return;
    await this.rest('trend_topics?on_conflict=day,term', {
      method: 'POST',
      body: rows,
      prefer: 'resolution=merge-duplicates,return=minimal',
    });
  }

   async insertArticle(row) {
    await this.rest(encodeURIComponent(this.articlesTable), {
      method: 'POST',
      body: row,
      prefer: 'return=minimal',
    });
  }

  async deleteArticle(slugColumn, slug) {
    await this.rest(`${encodeURIComponent(this.articlesTable)}?${encodeURIComponent(slugColumn)}=eq.${encodeURIComponent(slug)}`, {
      method: 'DELETE',
      prefer: 'return=minimal',
    });
  }
}

export class MemoryStore {
  constructor() {
    this.drafts = [];
    this.articles = [];
    this.trendTopics = [];
    this._id = 0;
  }

  async insertDraft(draft) {
    if (this.drafts.some((d) => d.source_url === draft.source_url)) return null;
    const row = { id: ++this._id, created_at: new Date().toISOString(), telegram_message_id: null, ...draft };
    this.drafts.push(row);
    return { ...row };
  }

  async recentDrafts(sinceIso) {
    return this.drafts
      .filter((d) => d.created_at >= sinceIso)
      .map((d) => ({ source_url: d.source_url, source_title: d.source_title }));
  }

  async getDraftByMessage(messageId) {
    const d = this.drafts.find((x) => x.telegram_message_id === Number(messageId));
    return d ? { ...d } : null;
  }

  async updateDraft(id, patch) {
    const d = this.drafts.find((x) => x.id === Number(id));
    if (!d) return null;
    Object.assign(d, patch);
    return { ...d };
  }

  async claimDraft(id, toStatus, fromStatuses = ['pending']) {
    const d = this.drafts.find((x) => x.id === Number(id));
    if (!d || !fromStatuses.includes(d.status)) return null;
    d.status = toStatus;
    d.decided_at = new Date().toISOString();
    return { ...d };
  }

  async upsertTrendTopics(rows) {
    for (const r of rows) {
      const j = this.trendTopics.findIndex((x) => x.day === r.day && x.term === r.term);
      if (j >= 0) this.trendTopics[j] = { ...this.trendTopics[j], ...r };
      else this.trendTopics.push({ ...r });
    }
  }

  async insertArticle(row) {
    if (this.articles.some((a) => a.slug && a.slug === row.slug)) throw new Error('duplicate slug');
    this.articles.push({ ...row });
  }
}
