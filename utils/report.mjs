import { mkdir, writeFile } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { html as diff2htmlHtml } from 'diff2html';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REVIEWS_DIR = join(__dirname, '..', 'reviews');

export const SEVERITY_META = {
  CRITICAL:   { emoji: '🔴', color: '#ef4444', bg: '#fef2f2', border: '#fca5a5' },
  WARNING:    { emoji: '🟡', color: '#d97706', bg: '#fffbeb', border: '#fcd34d' },
  SUGGESTION: { emoji: '🔵', color: '#3b82f6', bg: '#eff6ff', border: '#93c5fd' },
  LOOKS_GOOD: { emoji: '✅', color: '#16a34a', bg: '#f0fdf4', border: '#86efac' },
};

export function buildHtml({ prNumber, title, diff, comments }) {
  const diffHtml = diff2htmlHtml(diff, {
    drawFileList: true,
    matching: 'lines',
    outputFormat: 'side-by-side',
  });

  const bySeverity = { CRITICAL: [], WARNING: [], SUGGESTION: [], LOOKS_GOOD: [] };
  for (const c of comments) {
    (bySeverity[c.severity] ?? bySeverity.SUGGESTION).push(c);
  }

  function escHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function renderCommentCards(list) {
    return list.map(c => {
      const m = SEVERITY_META[c.severity] ?? SEVERITY_META.SUGGESTION;
      return `
        <div class="comment-card" style="border-left:4px solid ${m.border}; background:${m.bg}; padding:12px 16px; margin-bottom:10px; border-radius:6px;">
          <div style="display:flex; align-items:center; gap:8px; margin-bottom:6px;">
            <span>${m.emoji}</span>
            <span style="font-weight:600; color:${m.color}; font-size:0.85rem; text-transform:uppercase;">${c.severity}</span>
            <span style="color:#6b7280; font-size:0.8rem; font-family:monospace;">${c.file}${c.line ? ` · line ${c.line}` : ''}</span>
          </div>
          <p style="margin:0; color:#1f2937; font-size:0.9rem; line-height:1.5;">${escHtml(c.comment)}</p>
        </div>`;
    }).join('');
  }

  const sections = Object.entries(bySeverity)
    .filter(([, list]) => list.length > 0)
    .map(([sev, list]) => {
      const m = SEVERITY_META[sev];
      return `
        <div class="section">
          <h3 style="margin:0 0 12px; font-size:1rem; color:${m.color};">${m.emoji} ${sev} <span style="font-weight:400; color:#9ca3af;">(${list.length})</span></h3>
          ${renderCommentCards(list)}
        </div>`;
    }).join('');

  const totalIssues = comments.filter(c => c.severity !== 'LOOKS_GOOD').length;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>PR #${prNumber} Review: ${escHtml(title)}</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/diff2html/bundles/css/diff2html.min.css">
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f9fafb; color: #111827; }
    .header { background: #1e293b; color: white; padding: 20px 32px; }
    .header h1 { margin: 0 0 4px; font-size: 1.25rem; font-weight: 600; }
    .header .meta { color: #94a3b8; font-size: 0.85rem; }
    .layout { display: grid; grid-template-columns: 340px 1fr; min-height: calc(100vh - 80px); }
    .sidebar { background: white; border-right: 1px solid #e5e7eb; padding: 20px; overflow-y: auto; }
    .sidebar h2 { margin: 0 0 16px; font-size: 0.95rem; color: #374151; border-bottom: 1px solid #f3f4f6; padding-bottom: 10px; }
    .section { margin-bottom: 24px; }
    .stat-row { display: flex; gap: 8px; margin-bottom: 16px; flex-wrap: wrap; }
    .stat { padding: 6px 12px; border-radius: 6px; font-size: 0.8rem; font-weight: 600; }
    .diff-area { padding: 20px; overflow-x: auto; }
    .diff-area h2 { margin: 0 0 16px; font-size: 0.95rem; color: #374151; }
    .d2h-wrapper { font-size: 0.8rem; }
  </style>
</head>
<body>
  <div class="header">
    <h1>PR #${prNumber}: ${escHtml(title)}</h1>
    <div class="meta">${totalIssues} issue${totalIssues !== 1 ? 's' : ''} found · Generated ${new Date().toLocaleString()}</div>
  </div>
  <div class="layout">
    <div class="sidebar">
      <h2>Claude's Review</h2>
      <div class="stat-row">
        ${Object.entries(bySeverity).map(([sev, list]) => {
          if (!list.length) return '';
          const m = SEVERITY_META[sev];
          return `<span class="stat" style="background:${m.bg}; color:${m.color};">${m.emoji} ${list.length} ${sev}</span>`;
        }).join('')}
      </div>
      ${sections}
    </div>
    <div class="diff-area">
      <h2>Diff</h2>
      <div class="d2h-wrapper">${diffHtml}</div>
    </div>
  </div>
</body>
</html>`;
}

export async function saveReport(prNumber, title, html) {
  await mkdir(REVIEWS_DIR, { recursive: true });
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
  const filename = `pr-${prNumber}-${slug}.html`;
  await writeFile(join(REVIEWS_DIR, filename), html);
  return filename;
}
