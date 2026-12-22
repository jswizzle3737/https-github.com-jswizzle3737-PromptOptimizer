import test from 'node:test';
import assert from 'node:assert/strict';
import { lintPrompt2026, stripLegacyClutter } from '../shared/prompt-linter.js';
import { SDK_TARGETS, recommendEffortLevel, generateSdkSnippet } from '../shared/sdk-export.js';
import {
  buildJudgeSystemPrompt,
  buildJudgeUserMessage,
  evaluatePairOffline,
  parseLlmJudgeResponse
} from '../shared/prompt-eval.js';
import { DEFAULT_FRAMEWORKS, generateOfflineOptimization } from '../shared/frameworks.js';
import { evaluateRubric } from '../shared/rubric-scorer.js';

test('lintPrompt2026 detects legacy CoT, shouting, self-check filler, inflated personas, and mixed delimiters', () => {
  const cluttered = `### Instructions
Act as a world-class 10x ninja engineer.
CRITICAL! YOU MUST ALWAYS think carefully step-by-step before answering.
<data>
{{payload}}
</data>
Please double-check your work carefully before responding.`;

  const res = lintPrompt2026(cluttered);
  const ids = res.issues.map(i => i.id);
  assert.equal(res.clean, false);
  assert.ok(ids.includes('legacy_cot'));
  assert.ok(ids.includes('self_check_clutter'));
  assert.ok(ids.includes('shouting_imperatives'));
  assert.ok(ids.includes('invented_seniority'));
  assert.ok(ids.includes('mixed_delimiters'));
  assert.ok(res.estimatedClutterTokens > 0);
});

test('stripLegacyClutter removes obsolete clutter while preserving fenced code blocks and variables', () => {
  const raw = `Act as a world-class rockstar developer.
CRITICAL! Could you please kindly refactor {{service_name}} and think step-by-step.
\`\`\`ts
// think step-by-step comment inside code must survive
const CRITICAL = "keep";
\`\`\`
Please double-check your work.`;

  const { cleaned, removedCount } = stripLegacyClutter(raw);
  assert.ok(removedCount >= 4, `Expected >= 4 removals, got ${removedCount}`);
  assert.doesNotMatch(cleaned, /world-class rockstar/i);
  assert.doesNotMatch(cleaned, /could you please kindly/i);
  assert.doesNotMatch(cleaned, /double-check your work/i);
  assert.match(cleaned, /\{\{service_name\}\}/);
  assert.match(cleaned, /\/\/ think step-by-step comment inside code must survive/);
  assert.match(cleaned, /const CRITICAL = "keep";/);

  const leadingConj = stripLegacyClutter('Could you please kindly think step-by-step and refactor the billing webhook handler.');
  assert.equal(leadingConj.cleaned, 'Refactor the billing webhook handler.');
});

test('recommendEffortLevel calibrates low, medium, and high tiers accurately', () => {
  assert.equal(recommendEffortLevel('Fix grammar in one sentence.').effort, 'low');
  assert.equal(
    recommendEffortLevel('Compare two REST pagination designs and summarize pros and cons in a table for backend engineers.').effort,
    'medium'
  );
  assert.equal(
    recommendEffortLevel('Design a distributed multi-step migration architecture with strict verification gates and security audit criteria.').effort,
    'high'
  );
});

test('generateSdkSnippet produces modern 2026 TypeScript and Python snippets for Gemini, OpenAI, and Claude', () => {
  assert.equal(SDK_TARGETS.length, 3);

  const gemTs = generateSdkSnippet({ prompt: 'Audit `auth` ${x}', targetId: 'gemini', language: 'typescript', effort: 'high' });
  assert.match(gemTs.code, /ai\.interactions\.create/);
  assert.match(gemTs.code, /thinking_level: "high"/);
  assert.match(gemTs.code, /\\`auth\\`/);

  const gemPy = generateSdkSnippet({ prompt: 'Summarize', targetId: 'gemini', language: 'python', effort: 'low' });
  assert.match(gemPy.code, /client\.interactions\.create/);
  assert.match(gemPy.code, /"thinking_level": "low"/);

  const oaiTs = generateSdkSnippet({ prompt: 'Refactor API', targetId: 'openai', language: 'typescript', effort: 'medium' });
  assert.match(oaiTs.code, /client\.responses\.create/);
  assert.match(oaiTs.code, /reasoning: \{ effort: "medium" \}/);
  assert.doesNotMatch(oaiTs.code, /temperature/);

  const oaiPy = generateSdkSnippet({ prompt: 'Refactor API', targetId: 'openai', language: 'python', effort: 'high' });
  assert.match(oaiPy.code, /client\.responses\.create/);
  assert.match(oaiPy.code, /reasoning=\{"effort": "high"\}/);

  const claudeTs = generateSdkSnippet({ prompt: 'Review contract', targetId: 'anthropic', language: 'typescript', effort: 'high' });
  assert.match(claudeTs.code, /client\.messages\.create/);
  assert.match(claudeTs.code, /output_config: \{ effort: "high" \}/);

  const claudePy = generateSdkSnippet({ prompt: 'Review contract', targetId: 'anthropic', language: 'python', effort: 'low' });
  assert.match(claudePy.code, /output_config=\{"effort": "low"\}/);
});

test('evaluatePairOffline clearly picks structured 2026 prompt over cluttered draft', () => {
  const promptA = 'Could you please kindly think step-by-step and write something about our API migration?';
  const promptB = `<objective>
Produce a phased API v2 migration plan for the billing service.
</objective>
<constraints>
- Do not break existing v1 webhook signatures.
- Return a Markdown table with Owner, Phase, Rollback Trigger, and Verification Gate.
- If traffic metrics are missing, list exact assumptions instead of guessing.
</constraints>`;

  const res = evaluatePairOffline({
    promptA,
    promptB,
    labelA: 'Draft',
    labelB: 'Agent Spec',
    testInput: 'billing webhook rollback verification'
  });

  assert.equal(res.winner, 'B');
  assert.equal(res.verdictA, 'NEEDS_WORK');
  assert.equal(res.verdictB, 'PASS');
  assert.ok(res.scoreB > res.scoreA);
  assert.equal(res.metricsB.clutterWarnings, 0);
  assert.ok(res.metricsB.testCoverage !== null && res.metricsB.testCoverage >= 75);
});

test('buildJudge prompts and parseLlmJudgeResponse handle clean JSON and malformed text safely', () => {
  const sys = buildJudgeSystemPrompt();
  assert.match(sys, /read-only/i);
  const msg = buildJudgeUserMessage({ promptA: 'A', promptB: 'B', testInput: 'edge case' });
  assert.match(msg, /<prompt_a>/);
  assert.match(msg, /<prompt_b>/);
  assert.match(msg, /<test_input>/);

  const parsed = parseLlmJudgeResponse('```json\n{"winner":"B","verdictA":"NEEDS_WORK","verdictB":"PASS","scoreA":42,"scoreB":91,"summary":"B adds strict constraints.","findings":[{"side":"A","severity":"high","message":"Missing output schema"}]}\n```');
  assert.ok(parsed);
  assert.equal(parsed.winner, 'B');
  assert.equal(parsed.verdictB, 'PASS');
  assert.equal(parsed.scoreB, 91);
  assert.equal(parsed.findings.length, 1);

  assert.equal(parseLlmJudgeResponse('not json at all'), null);
});

test('2026 default frameworks offline output produces zero legacy clutter warnings', () => {
  const sampleDraft = 'Audit the OAuth callback handler for CSRF and redirect vulnerabilities.';
  for (const fw of DEFAULT_FRAMEWORKS) {
    const out = generateOfflineOptimization(sampleDraft, fw.id, DEFAULT_FRAMEWORKS);
    const rubric = evaluateRubric(out);
    assert.equal(
      rubric.lint.warningCount,
      0,
      `Framework "${fw.id}" produced legacy clutter warning(s): ${JSON.stringify(rubric.lint.issues)}`
    );
  }
});
