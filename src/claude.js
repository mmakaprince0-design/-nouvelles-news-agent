import { sleep } from './util.js';

/**
 * Sends one prompt to Claude and returns the parsed JSON object from the reply.
 * Retries on rate limits and server errors.
 */
export async function claudeJson({
  system,
  user,
  apiKey,
  model,
  fetchImpl = globalThis.fetch,
  maxTokens = 4000,
  retries = 2,
  retryDelayMs = 1500,
}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        system,
        messages: [{ role: 'user', content: user }],
      }),
      signal: AbortSignal.timeout(90000),
    });

    if (res.ok) {
      const data = await res.json();
      const text = (data.content || []).map((b) => b.text || '').join('');
      const start = text.indexOf('{');
      const end = text.lastIndexOf('}');
      try {
        if (start === -1 || end <= start) throw new Error('No JSON in model reply');
        return JSON.parse(text.slice(start, end + 1));
      } catch (e) {
        // The model sometimes returns broken or cut-off JSON. Ask again before giving up.
        if (attempt < retries) {
          await sleep(retryDelayMs);
          continue;
        }
        const why = data.stop_reason ? ` (stop: ${data.stop_reason})` : '';
        throw new Error(`${e.message}${why}: ${text.slice(0, 80).replace(/\s+/g, ' ')}`);
      }
    }

    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      await sleep(retryDelayMs * (attempt + 1));
      continue;
    }
    const body = await res.text().catch(() => '');
    throw new Error(`Claude API ${res.status}: ${body.slice(0, 200)}`);
  }
}
