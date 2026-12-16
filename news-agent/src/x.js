// Optional source: recent posts from the X accounts you list in X_ACCOUNTS.
// Uses the OFFICIAL X API (needs a paid developer plan and a bearer token).
// It stays switched off until both X_BEARER_TOKEN and X_ACCOUNTS are set.
//
// NOTE: written against the public X API v2 documentation but not run against a live
// account yet. Test it once with your token and check the daily Telegram summary.

const API = 'https://api.x.com/2';

async function xGet(path, token, fetchImpl) {
  const res = await fetchImpl(`${API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`X API ${res.status}: ${body.slice(0, 200)}`);
  }
  return res.json();
}

export async function fetchXPosts({ token, accounts, sinceHours = 36, maxPerAccount = 10, fetchImpl = globalThis.fetch, now = new Date() }) {
  if (!token || !accounts.length) return [];
  const users = await xGet(`/users/by?usernames=${encodeURIComponent(accounts.slice(0, 100).join(','))}`, token, fetchImpl);
  const since = new Date(now.getTime() - sinceHours * 3600 * 1000).toISOString();
  const items = [];

  for (const user of users.data || []) {
    const q = `/users/${user.id}/tweets?max_results=${Math.min(Math.max(maxPerAccount, 5), 100)}` +
      `&exclude=retweets,replies&tweet.fields=created_at&start_time=${encodeURIComponent(since)}`;
    const posts = await xGet(q, token, fetchImpl);
    for (const t of posts.data || []) {
      items.push({
        source: `@${user.username}`,
        title: t.text.replace(/\s+/g, ' ').slice(0, 110),
        url: `https://x.com/${user.username}/status/${t.id}`,
        excerpt: t.text.replace(/\s+/g, ' '),
        publishedAt: t.created_at ? new Date(t.created_at) : null,
      });
    }
  }
  return items;
}
