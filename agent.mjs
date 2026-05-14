import 'dotenv/config';
import { ChatBedrockConverse } from '@langchain/aws';
import { StateGraph, MessagesAnnotation, END, START } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { TOOLS } from './utils/tools.mjs';
import { buildHtml, saveReport } from './utils/report.mjs';

// ─── Model ────────────────────────────────────────────────────────────────────

const MODEL_ID = 'us.anthropic.claude-haiku-4-5-20251001-v1:0';

const model = new ChatBedrockConverse({
  model: MODEL_ID,
  region: process.env.AWS_REGION || 'us-east-1',
  maxTokens: 10000,
}).bindTools(TOOLS);

// ─── System prompt ────────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are a PR review agent with three tools: fetch_pr_data, review_pr, and post_github_comment.

When to use what tool:
1. fetch_pr_data — get the PR diff and metadata
2. review_pr — analyse the diff and get structured comments
3. post_github_comment — post comments to the PR. Only post CRITICAL, WARNING, and SUGGESTION (pass owner, repo, prNumber from tool 1 and the filtered comments from tool 2)`;

// ─── Graph nodes ──────────────────────────────────────────────────────────────

async function llmNode(state) {
  // Prepend system prompt on the first call only — not stored in state
  const hasSystem = state.messages.some(m => m._getType() === 'system');
  const messages = hasSystem
    ? state.messages
    : [new SystemMessage(SYSTEM_PROMPT), ...state.messages];

  const response = await model.invoke(messages);
  return { messages: [response] };
}

const toolNode = new ToolNode(TOOLS);

// ─── Conditional edge ─────────────────────────────────────────────────────────

function shouldContinue(state) {
  const last = state.messages.at(-1);
  return last.tool_calls?.length > 0 ? 'tools' : END;
}

// ─── Graph definition ─────────────────────────────────────────────────────────
//
//  [START] → [llm_node] → shouldContinue → [tool_node] → [llm_node] (loop back)
//                                        ↘ [END]

const graph = new StateGraph(MessagesAnnotation)
  .addNode('llm_node', llmNode)
  .addNode('tool_node', toolNode)
  .addEdge(START, 'llm_node')
  .addConditionalEdges('llm_node', shouldContinue, { tools: 'tool_node', [END]: END })
  .addEdge('tool_node', 'llm_node')
  .compile();

// ─── CLI entry point ──────────────────────────────────────────────────────────

const url = process.argv[2];
if (!url) {
  console.error('Usage: node agent.mjs <github-pr-url>');
  process.exit(1);
}

console.log(`\nStarting PR review agent for: ${url}\n`);

// ─── Streaming run ────────────────────────────────────────────────────────────

let finalState;

const stream = await graph.stream(
  { messages: [new HumanMessage(`Please review this PR: ${url}`)] },
  { streamMode: 'values', recursionLimit: 15 }
);

for await (const state of stream) {
  finalState = state;

  const last = state.messages.at(-1);
  const type = last._getType();

  if (type === 'ai' && last.tool_calls?.length > 0) {
    last.tool_calls.forEach(tc => console.log(`  ⚙  ${tc.name}...`));
  } else if (type === 'tool') {
    console.log(`  ✓  ${last.name} done`);
  }
}

// ─── Extract tool outputs from ToolMessages ───────────────────────────────────
//
// After the graph finishes, finalState.messages holds the full conversation:
//   HumanMessage → AIMessage (tool_calls) → ToolMessage → AIMessage (tool_calls) → ...
//
// Each ToolMessage has .name (the tool that ran) and .content (JSON string the
// tool function returned). We group them by name and parse the last occurrence.

const toolOutputs = {};
for (const msg of finalState.messages) {
  if (msg._getType() === 'tool') {
    toolOutputs[msg.name] = JSON.parse(msg.content);
  }
}

const prData   = toolOutputs['fetch_pr_data'];
const comments = toolOutputs['review_pr'];

if (!prData || !comments) {
  console.error('Agent did not produce the expected tool outputs. Aborting report.');
  process.exit(1);
}

// ─── Build and save the HTML report ──────────────────────────────────────────

const html     = buildHtml({ ...prData, comments });
const filename = await saveReport(prData.prNumber, prData.title, html);

// ─── Print summary ────────────────────────────────────────────────────────────

const counts = { CRITICAL: 0, WARNING: 0, SUGGESTION: 0, LOOKS_GOOD: 0 };
for (const c of comments) counts[c.severity] = (counts[c.severity] ?? 0) + 1;

console.log('\n' + '─'.repeat(50));
console.log(`  🔴 Critical:   ${counts.CRITICAL}`);
console.log(`  🟡 Warning:    ${counts.WARNING}`);
console.log(`  🔵 Suggestion: ${counts.SUGGESTION}`);
console.log(`  ✅ Looks good: ${counts.LOOKS_GOOD}`);
console.log('─'.repeat(50));
console.log(`\n  Report saved → reviews/${filename}\n`);
