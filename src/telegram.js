import { CATEGORIES } from './config.js';
import { escapeHtml } from './util.js';

export function keyboard(id) {
  return [[
    { text: '✅ Approve & publish', callback_data: `a:${id}` },
    { text: '❌ Reject', callback_data: `r:${id}` },
  ]];
}
export function unpublishKeyboard(id) {
  return [[{ text: '↩️ Unpublish', callback_data: `u:${id}` }]];
}
export function formatCard(d, status = '') {
  const lines = [
    `<b>📰 ${escapeHtml(d.headline)}</b>`,
    `<i>${escapeHtml(d.category)} · ${escapeHtml(d.confidence || 'n/a')} confidence</i>`,
    '',
    escapeHtml(d.summary),
    '',
    `Source: <a href="${escapeHtml(d.source_url)}">${escapeHtml(d.source_name)}</a>`,
    `<i>Draft #${d.id}. To edit, reply to this message with title: …, summary: … or category: …</i>`,
  ];
  if (status) lines.push('', escapeHtml(status));
  return lines.join('\n');
}

/** Reads "title: ...", "summary: ...", "category: ..." lines from a reply. */
export function parseEdit(text = '') {
  const edits = {};
  let key = null;
  for (const line of String(text).split('\n')) {
    const m = line.match(/^\s*(title|headline|summary|category)\s*:\s*(.*)$/i);
    if (m) {
      key = m[1].toLowerCase() === 'headline' ? 'title' : m[1].toLowerCase();
      edits[key] = m[2].trim();
    } else if (key && line.trim()) {
      edits[key] += ` ${line.trim()}`;
    }
  }
  const out = {};
  if (edits.title) out.headline = edits.title;
  if (edits.summary) out.summary = edits.summary;
  if (edits.category) {
    const c = CATEGORIES.find((x) => x.toLowerCase() === edits.category.toLowerCase());
    if (!c) return { error: `Category must be one of: ${CATEGORIES.join(', ')}` };
    out.category = c;
  }
  return out;
}

export class Telegram {
  constructor(token, chatId, fetchImpl = globalThis.fetch) {
    this.token = token;
    this.chatId = String(chatId);
    this.fetchImpl = fetchImpl;
  }

  async call(method, params = {}) {
    const f = this.fetchImpl;
    const res = await f(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(30000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(`Telegram ${method} failed: ${data.description || res.status}`);
    }
    return data.result;
  }

  /** Fails early (before any Claude calls) if the bot cannot message you. */
  verify() {
    return this.call('getChat', { chat_id: this.chatId });
  }

  async sendText(text) {
    const r = await this.call('sendMessage', { chat_id: this.chatId, text, disable_web_page_preview: true });
    return r.message_id;
  }

  async sendHtml(text) {
    const r = await this.call('sendMessage', {
      chat_id: this.chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    });
    return r.message_id;
  }

    async sendDraft(draft, { status = '', buttons } = {}) {
    const r = await this.call('sendMessage', {
      chat_id: this.chatId,
      text: formatCard(draft, status),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: buttons || keyboard(draft.id) },
    });
    return r.message_id;
  }

  getUpdates() {
    return this.call('getUpdates', { timeout: 0, allowed_updates: ['callback_query', 'message'] });
  }

  /** Tells Telegram we handled everything up to lastUpdateId, so it is not delivered again. */
  confirmUpdates(lastUpdateId) {
    return this.call('getUpdates', { offset: lastUpdateId + 1, limit: 1, timeout: 0 });
  }

  answerCallback(callbackId, text) {
    return this.call('answerCallbackQuery', { callback_query_id: callbackId, text });
  }

  editCard(messageId, text, withButtons, draftId) {
    return this.call('editMessageText', {
      chat_id: this.chatId,
      message_id: messageId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: withButtons ? keyboard(draftId) : [] },
    });
  }
}
