/**
 * Target-Aware Reasoning Effort Recommender & 2026 Frontier SDK Exporter.
 *
 * Generates ready-to-paste TypeScript and Python SDK snippets tailored to
 * 2026 provider APIs:
 * - Gemini 4 Interactions API (`thinking_level`)
 * - OpenAI Responses API (`reasoning.effort`, omitting deprecated `temperature`)
 * - Claude 5.5 Messages API (`output_config.effort`)
 */

import { estimateTokens } from './estimate.js';

export const SDK_TARGETS = [
  { id: 'gemini', name: 'Gemini (Interactions API)', defaultModel: 'gemini-4-neon' },
  { id: 'openai', name: 'OpenAI (Responses API)', defaultModel: 'gpt-6-luna' },
  { id: 'anthropic', name: 'Claude (Messages API)', defaultModel: 'claude-opus-5-5' }
];

/**
 * Recommend a 2026 reasoning effort tier based on prompt complexity signals.
 * @param {string} prompt
 * @returns {{ effort: 'low' | 'medium' | 'high', reason: string }}
 */
export function recommendEffortLevel(prompt) {
  const text = String(prompt ?? '').trim();
  if (!text) {
    return { effort: 'low', reason: 'Empty or minimal prompt.' };
  }

  const tokens = estimateTokens(text);
  const hasHighComplexity =
    /\b(architecture|security audit|trade-?offs?|counterexample|verification gate|acceptance criteria|multi-step|agent spec|contract|nda|indemnity|root cause|migration|concurrency|distributed)\b/i.test(text);
  const hasMediumComplexity =
    /\b(analyze|compare|refactor|implement|design|review|debug|test plan|schema|rubric|evaluate)\b/i.test(text);
  const hasSimpleTask =
    /\b(shorten|summarize|rephrase|typo|grammar|translate|one sentence|tl;dr)\b/i.test(text) && tokens < 120;

  if (hasHighComplexity || tokens >= 350) {
    return {
      effort: 'high',
      reason: 'Multi-constraint, architectural, legal, or verification-heavy prompt benefits from deeper reasoning.'
    };
  }
  if ((hasSimpleTask && !hasMediumComplexity) || (tokens < 60 && !hasMediumComplexity)) {
    return {
      effort: 'low',
      reason: 'Short, direct transformation—low reasoning effort minimizes latency and cost.'
    };
  }
  return {
    effort: 'medium',
    reason: 'Balanced reasoning effort for structured analysis, drafting, or code tasks.'
  };
}

function escapeTsTemplate(text) {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/\$\{/g, '\\${');
}

function escapePyTripleQuote(text) {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"""/g, '\\"\\"\\"');
}

/**
 * Generate a copyable SDK snippet for the chosen provider & language.
 * @param {{
 *   prompt: string,
 *   targetId?: 'gemini' | 'openai' | 'anthropic',
 *   language?: 'typescript' | 'python',
 *   effort?: 'low' | 'medium' | 'high',
 *   model?: string,
 *   systemPrompt?: string
 * }} opts
 * @returns {{ code: string, targetId: string, language: string, effort: string, model: string, notes: string[] }}
 */
export function generateSdkSnippet({
  prompt,
  targetId = 'gemini',
  language = 'typescript',
  effort,
  model,
  systemPrompt = ''
} = {}) {
  const target = SDK_TARGETS.find(t => t.id === targetId) || SDK_TARGETS[0];
  const lang = language === 'python' ? 'python' : 'typescript';
  const rec = recommendEffortLevel(prompt);
  const resolvedEffort = ['low', 'medium', 'high'].includes(effort) ? effort : rec.effort;
  const resolvedModel = String(model || '').trim() || target.defaultModel;
  const cleanPrompt = String(prompt ?? '').trim();
  const cleanSystem = String(systemPrompt ?? '').trim();

  if (target.id === 'gemini') {
    const notes = [
      `Uses Gemini Interactions API with thinking_level="${resolvedEffort}".`,
      'Reads GEMINI_API_KEY from environment variables.'
    ];
    if (lang === 'typescript') {
      const sysLine = cleanSystem
        ? `  system_instruction: \`${escapeTsTemplate(cleanSystem)}\`,\n`
        : '';
      const code = `import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const interaction = await ai.interactions.create({
  model: "${resolvedModel}",
${sysLine}  input: \`${escapeTsTemplate(cleanPrompt)}\`,
  generation_config: {
    thinking_level: "${resolvedEffort}"
  }
});

console.log(interaction.outputs?.at(-1)?.text ?? "");`;
      return { code, targetId: target.id, language: lang, effort: resolvedEffort, model: resolvedModel, notes };
    }
    const sysLine = cleanSystem
      ? `    system_instruction="""${escapePyTripleQuote(cleanSystem)}""",\n`
      : '';
    const code = `from google import genai

client = genai.Client()

interaction = client.interactions.create(
    model="${resolvedModel}",
${sysLine}    input="""${escapePyTripleQuote(cleanPrompt)}""",
    generation_config={
        "thinking_level": "${resolvedEffort}",
    },
)

print(interaction.outputs[-1].text)`;
    return { code, targetId: target.id, language: lang, effort: resolvedEffort, model: resolvedModel, notes };
  }

  if (target.id === 'openai') {
    const notes = [
      `Uses OpenAI Responses API with reasoning.effort="${resolvedEffort}".`,
      'Omits deprecated temperature parameter for reasoning models.'
    ];
    if (lang === 'typescript') {
      const sysLine = cleanSystem
        ? `  instructions: \`${escapeTsTemplate(cleanSystem)}\`,\n`
        : '';
      const code = `import OpenAI from "openai";

const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const response = await client.responses.create({
  model: "${resolvedModel}",
  reasoning: { effort: "${resolvedEffort}" },
${sysLine}  input: \`${escapeTsTemplate(cleanPrompt)}\`
});

console.log(response.output_text);`;
      return { code, targetId: target.id, language: lang, effort: resolvedEffort, model: resolvedModel, notes };
    }
    const sysLine = cleanSystem
      ? `    instructions="""${escapePyTripleQuote(cleanSystem)}""",\n`
      : '';
    const code = `from openai import OpenAI

client = OpenAI()

response = client.responses.create(
    model="${resolvedModel}",
    reasoning={"effort": "${resolvedEffort}"},
${sysLine}    input="""${escapePyTripleQuote(cleanPrompt)}""",
)

print(response.output_text)`;
    return { code, targetId: target.id, language: lang, effort: resolvedEffort, model: resolvedModel, notes };
  }

  // Anthropic Claude 5.5
  const notes = [
    `Uses Anthropic Messages API with output_config.effort="${resolvedEffort}".`,
    'Reads ANTHROPIC_API_KEY from environment variables.'
  ];
  if (lang === 'typescript') {
    const sysLine = cleanSystem
      ? `  system: \`${escapeTsTemplate(cleanSystem)}\`,\n`
      : '';
    const code = `import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const message = await client.messages.create({
  model: "${resolvedModel}",
  max_tokens: 4096,
  output_config: { effort: "${resolvedEffort}" },
${sysLine}  messages: [
    { role: "user", content: \`${escapeTsTemplate(cleanPrompt)}\` }
  ]
});

console.log(message.content.map(b => (b.type === "text" ? b.text : "")).join(""));`;
    return { code, targetId: target.id, language: lang, effort: resolvedEffort, model: resolvedModel, notes };
  }
  const sysLine = cleanSystem
    ? `    system="""${escapePyTripleQuote(cleanSystem)}""",\n`
    : '';
  const code = `import anthropic

client = anthropic.Anthropic()

message = client.messages.create(
    model="${resolvedModel}",
    max_tokens=4096,
    output_config={"effort": "${resolvedEffort}"},
${sysLine}    messages=[
        {"role": "user", "content": """${escapePyTripleQuote(cleanPrompt)}"""}
    ],
)

print("".join(b.text for b in message.content if b.type == "text"))`;
  return { code, targetId: target.id, language: lang, effort: resolvedEffort, model: resolvedModel, notes };
}
