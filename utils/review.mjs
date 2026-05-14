import { ChatBedrockConverse } from '@langchain/aws';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';

const MODEL_ID = 'us.anthropic.claude-haiku-4-5-20251001-v1:0';

const SYSTEM_PROMPT = `You are an expert code reviewer. Review the pull request diff and return ONLY a JSON array — no prose, no markdown fences.

Each element must have exactly these fields:
  { "file": "<filename from diff>", "severity": "<CRITICAL|WARNING|SUGGESTION|LOOKS_GOOD>", "line": <line number or null>, "comment": "<actionable feedback>" }

Rules:
- CRITICAL = bugs, security issues, data loss
- WARNING = missing error handling, bad practices
- SUGGESTION = readability, naming improvements
- LOOKS_GOOD = things done well (include at least one)
- Return ONLY the JSON array, starting with [ and ending with ]`;

export async function reviewPr({ title, body, diff }) {
  const model = new ChatBedrockConverse({
    model: MODEL_ID,
    region: process.env.AWS_REGION || 'us-east-1',
    maxTokens: 10000,
  });

  const response = await model.invoke([
    new SystemMessage(SYSTEM_PROMPT),
    new HumanMessage(`PR Title: ${title}\nDescription: ${body ?? '(no description)'}\n\nDiff:\n${diff}`),
  ]);

  const raw = typeof response.content === 'string'
    ? response.content
    : response.content.find(b => b.type === 'text')?.text ?? '';

  const jsonText = raw.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '').trim();
  try {
    return JSON.parse(jsonText);
  } catch {
    console.error('Could not parse Claude response as JSON. Raw:\n' + raw);
    process.exit(1);
  }
}
