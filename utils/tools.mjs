import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import fetch from 'node-fetch';
import { parsePrUrl, fetchPrData } from './github.mjs';
import { reviewPr } from './review.mjs';

// ─── Tool 1: fetch_pr_data ────────────────────────────────────────────────────

export const fetchPrDataTool = tool(
  async ({ url }) => {
    const { owner, repo, prNumber } = parsePrUrl(url);
    return JSON.stringify(await fetchPrData(owner, repo, prNumber));
  },
  {
    name: 'fetch_pr_data',
    description: 'Fetches PR metadata and diff from GitHub given a PR URL.',
    schema: z.object({
      url: z.string().describe('Full GitHub PR URL'),
    }),
  }
);

// ─── Tool 2: review_pr ───────────────────────────────────────────────────────

export const reviewPrTool = tool(
  async ({ title, body, diff, prNumber }) =>
    JSON.stringify(await reviewPr({ title, body, diff, prNumber })),
  {
    name: 'review_pr',
    description: 'Reviews a PR diff and returns a structured list of code review comments.',
    schema: z.object({
      title:    z.string().describe('PR title'),
      body:     z.string().optional().describe('PR description body'),
      diff:     z.string().describe('Raw unified diff text'),
      prNumber: z.string().describe('PR number as a string'),
    }),
  }
);

// ─── Tool 3: post_github_comment ─────────────────────────────────────────────

export const postGithubCommentTool = tool(
  async ({ owner, repo, prNumber, comments }) => {
    const EMOJI = { CRITICAL: '🔴', WARNING: '🟡', SUGGESTION: '🔵' };
    const lines = ['## Code Review\n'];

    for (const sev of ['CRITICAL', 'WARNING', 'SUGGESTION']) {
      const group = comments.filter(c => c.severity === sev);
      if (!group.length) continue;
      lines.push(`### ${EMOJI[sev]} ${sev}\n`);
      for (const c of group) {
        const loc = c.line ? `\`${c.file}:${c.line}\`` : `\`${c.file}\``;
        lines.push(`- **${loc}** — ${c.comment}`);
      }
      lines.push('');
    }

    lines.push('---\n*Posted by PR Review Agent (LangGraph)*');

    const res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/issues/${prNumber}/comments`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
          'Content-Type': 'application/json',
          'User-Agent': 'pr-review-agent',
        },
        body: JSON.stringify({ body: lines.join('\n') }),
      }
    );

    if (!res.ok) throw new Error(`GitHub comment failed: ${res.status} ${res.statusText}`);
    return JSON.stringify({ url: (await res.json()).html_url });
  },
  {
    name: 'post_github_comment',
    description:
      'Posts the code review as a markdown comment on the GitHub PR. Only include CRITICAL, WARNING, and SUGGESTION items — omit LOOKS_GOOD.',
    schema: z.object({
      owner:    z.string(),
      repo:     z.string(),
      prNumber: z.string(),
      comments: z.array(
        z.object({
          severity: z.enum(['CRITICAL', 'WARNING', 'SUGGESTION']),
          file:     z.string(),
          line:     z.number().nullable().optional(),
          comment:  z.string(),
        })
      ).describe('Review comments — only CRITICAL, WARNING, SUGGESTION severities'),
    }),
  }
);

// ─── Exported array for bindTools() and ToolNode ──────────────────────────────

export const TOOLS = [fetchPrDataTool, reviewPrTool, postGithubCommentTool];
