import fetch from 'node-fetch';

export function parsePrUrl(url) {
  const match = url.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
  if (!match) throw new Error('Invalid GitHub PR URL');
  return { owner: match[1], repo: match[2], prNumber: match[3] };
}

export async function fetchPrData(owner, repo, prNumber) {
  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/pulls/${prNumber}`;
  const headers = { 'User-Agent': 'pr-review-agent' };
  if (process.env.GITHUB_TOKEN) {
    headers['Authorization'] = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  const [metaRes, diffRes] = await Promise.all([
    fetch(apiUrl, { headers }),
    fetch(apiUrl, { headers: { ...headers, Accept: 'application/vnd.github.v3.diff' } }),
  ]);

  if (!metaRes.ok) throw new Error(`GitHub API error: ${metaRes.status} ${metaRes.statusText}`);

  const meta = await metaRes.json();
  let diff = await diffRes.text();

  if (diff.length > 50_000) {
    diff = diff.slice(0, 50_000) + '\n\n[Diff truncated to fit context window]';
  }
  return { title: meta.title, body: meta.body || '(no description)', diff, prNumber };
}
