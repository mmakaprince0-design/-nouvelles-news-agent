/**
 * Asks the repo that holds your Next.js site to rebuild and redeploy (see
 * site-repo-template/deploy-site.yml). Does nothing unless SITE_REPO and SITE_REPO_TOKEN are set.
 */
export async function triggerDeploy(cfg, fetchImpl = globalThis.fetch) {
  if (!cfg.deployRepo || !cfg.deployToken) return false;
  const res = await fetchImpl(`https://api.github.com/repos/${cfg.deployRepo}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.deployToken}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ event_type: 'news-approved' }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`GitHub dispatch failed: ${res.status}`);
  return true;
}
