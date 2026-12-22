/**
 * Automated Rubric Scoring Engine for Prompt Quality (2026 Frontier Standard).
 *
 * Evaluates prompts across three core dimensions:
 * 1. Clarity & Specificity (40% weight): Concrete directive verbs, explicit objective/scope, defined deliverable format, scannable layout.
 * 2. Constraints & Guardrails (35% weight): Negative boundaries, ambiguity/fallback handling, verifiable acceptance criteria, zero legacy clutter.
 * 3. Token & Context Efficiency (25% weight): High signal-to-noise ratio, elimination of conversational filler, delimiter hygiene.
 */

import { estimateTokens } from './estimate.js';
import { lintPrompt2026, stripLegacyClutter } from './prompt-linter.js';

const FLUFF_PATTERNS = [
  { phrase: 'I would like you to', pattern: /\bi would like you to\b/gi },
  { phrase: 'Could you please kindly', pattern: /\bcould you (?:please )?(?:kindly )?\b/gi },
  { phrase: 'Please feel free to', pattern: /\bplease feel free to\b/gi },
  { phrase: 'As an AI model', pattern: /\bas an (?:ai|language model)\b/gi },
  { phrase: 'I need your help with', pattern: /\bi need your help with\b/gi },
  { phrase: 'Can you help me', pattern: /\bcan you (?:help me )?(?:to )?\b/gi },
  { phrase: 'Hope you are doing well', pattern: /\bhope you (?:are doing|find this) well\b/gi },
  { phrase: 'In order to', pattern: /\bin order to\b/gi },
  { phrase: 'At your earliest convenience', pattern: /\bat your earliest convenience\b/gi },
  { phrase: 'Basically / Essentially', pattern: /\b(?:basically|essentially),?\b/gi }
];

function calculateGrade(score) {
  if (score >= 88) return 'Exceptional';
  if (score >= 70) return 'Strong';
  if (score >= 50) return 'Adequate';
  return 'Needs Work';
}

/**
 * Evaluate Clarity & Specificity (0 - 100)
 */
function evaluateClarity(text) {
  const clean = String(text ?? '').trim();
  const checks = [
    {
      id: 'active_verbs',
      label: 'Actionable directive verbs',
      weight: 25,
      passed: /\b(analyze|generate|synthesize|extract|refactor|design|audit|compare|implement|evaluate|formulate|summarize|convert|debug|draft|build|review|write|produce|create|inspect|verify|diagnose|outline|propose)\b/i.test(clean),
      tip: 'Use concrete action verbs (e.g. "Analyze", "Implement", "Audit") rather than vague requests ("Help with", "Do something").',
      cueToInsert: '\n\n### Objective\nAnalyze the input below and produce a concrete recommendation:'
    },
    {
      id: 'explicit_objective',
      label: 'Clear objective & scope',
      weight: 25,
      passed: /\b(objective|goal|task|scope|context|background|purpose|audience|target|deliverable|problem|role|perspective|act as|you are)\b|<(?:objective|goal|task|context|role)>/i.test(clean),
      tip: 'State the goal, operating context, or target audience explicitly up front.',
      cueToInsert: '\n\n### Objective & Context\n- Goal: [State exact outcome]\n- Audience / Consumer: [Who will use this output]'
    },
    {
      id: 'output_format',
      label: 'Defined deliverable format',
      weight: 25,
      passed: /\b(format|deliverable|output|markdown|json|table|bullet(?:ed)?|numbered list|sections?|csv|schema|diffs?|checklist|report|summary|verdict|pass\s*\/\s*fail|headings?)\b|<(?:output|format)>/i.test(clean),
      tip: 'Specify the exact expected output structure (e.g. Markdown sections, JSON schema, diff, or comparison table).',
      cueToInsert: '\n\n### Output Format\nReturn concise Markdown with clear headings, bullets, and a summary table.'
    },
    {
      id: 'structured_layout',
      label: 'Scannable structure',
      weight: 25,
      passed: /(?:^|\n)#{1,4}\s+|\n\s*[-*]\s+|\n\s*\d+\.\s+|<(?:context|task|objective|constraints|rules|output|format|acceptance|workflow)>/m.test(clean),
      tip: 'Organize instructions into clear headings, bullet lists, or XML sections so instructions and data stay cleanly separated.',
      cueToInsert: '\n\n### Execution Plan\n- Inspect the supplied inputs.\n- Address each requirement directly.\n- Deliver the final output in the specified format.'
    }
  ];

  const totalWeight = checks.reduce((sum, c) => sum + c.weight, 0);
  const earned = checks.filter(c => c.passed).reduce((sum, c) => sum + c.weight, 0);
  const score = totalWeight > 0 ? Math.round((earned / totalWeight) * 100) : 0;

  return {
    score: clean ? score : 0,
    grade: calculateGrade(clean ? score : 0),
    checks
  };
}

/**
 * Evaluate Constraints & Guardrails (0 - 100)
 */
function evaluateConstraints(text, lint) {
  const clean = String(text ?? '').trim();
  const antiPatternIssues = (lint?.issues || []).filter(
    i => i.id !== 'conversational_fluff' && i.id !== 'mixed_delimiters'
  );

  const checks = [
    {
      id: 'negative_constraints',
      label: 'Scope boundaries & exclusions',
      weight: 25,
      passed: /\b(do not|don't|must not|never|avoid|without|excluding|out of scope|only use|boundaries|constraints?|prohibit|no (?:fluff|hallucination|assumptions?|placeholders?|filler|preamble))\b/i.test(clean),
      tip: 'State explicit boundaries or exclusions so the model avoids out-of-scope edits, assumptions, and filler.',
      cueToInsert: '\n\n### Constraints\n- Omit conversational preamble and filler.\n- Do not invent missing facts, files, or citations.'
    },
    {
      id: 'edge_cases',
      label: 'Ambiguity & fallback handling',
      weight: 25,
      passed: /\b(edge case|if\s+(?:[a-z0-9_.-]+\s+){0,3}(?:is\s+|are\s+)?(?:invalid|missing|ambiguous|unknown|unclear|blocked|malformed)|fallback|error handling|failure mode|stop condition|flag missing|ask (?:before|clarifying)|uncertain|escalat|assumptions?)\b/i.test(clean),
      tip: 'Specify how the model should handle missing facts, ambiguous requirements, or blocked steps.',
      cueToInsert: '\n- If essential inputs are missing or ambiguous, list the exact gaps instead of guessing.'
    },
    {
      id: 'verification_criteria',
      label: 'Verifiable acceptance criteria',
      weight: 30,
      passed: /\b(verify|validate|verification|criteria|acceptance|definition of done|cite|sources?|quote|evidence|test|pass\b|fail\b|checkable|measurable|limit|under \d+|at most|at least|\d+ words?|\d+ bullets?)\b/i.test(clean),
      tip: 'Define checkable acceptance criteria, evidence requirements, or concrete bounds for what good looks like.',
      cueToInsert: '\n\n### Acceptance Criteria\n- Every claim is grounded in the supplied input or cited explicitly.\n- All constraints and format rules are satisfied.'
    },
    {
      id: 'no_legacy_clutter',
      label: '2026 frontier hygiene',
      weight: 20,
      passed: antiPatternIssues.length === 0,
      tip: antiPatternIssues.length
        ? `Remove legacy clutter (${antiPatternIssues.map(i => i.label).join(', ')}) for cleaner reasoning on modern models.`
        : 'Free of obsolete chain-of-thought, shouting, and inflated persona clutter.',
      cueToInsert: undefined
    }
  ];

  const totalWeight = checks.reduce((sum, c) => sum + c.weight, 0);
  const earned = checks.filter(c => c.passed).reduce((sum, c) => sum + c.weight, 0);
  const score = totalWeight > 0 ? Math.round((earned / totalWeight) * 100) : 0;

  return {
    score: clean ? score : 0,
    grade: calculateGrade(clean ? score : 0),
    checks
  };
}

/**
 * Evaluate Token & Context Efficiency (0 - 100)
 */
function evaluateEfficiency(text, lint) {
  const clean = String(text ?? '').trim();
  const words = clean ? clean.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;
  const estimatedTokens = estimateTokens(clean);

  const fluffFound = [];
  for (const item of FLUFF_PATTERNS) {
    const cloned = new RegExp(item.pattern.source, item.pattern.flags);
    if (cloned.test(clean)) {
      fluffFound.push(item.phrase);
    }
  }

  const hasMixed = (lint?.issues || []).some(i => i.id === 'mixed_delimiters');
  const hasStructure = /(?:^|\n)#{1,4}\s+|\n\s*[-*]\s+|\n\s*\d+\.\s+|<(?:context|task|objective|constraints|rules|output|format)>/m.test(clean);

  const checks = [
    {
      id: 'zero_fluff',
      label: 'No conversational filler',
      weight: 40,
      passed: fluffFound.length === 0,
      tip: fluffFound.length
        ? `Remove conversational filler phrases (${fluffFound.slice(0, 3).join(', ')}).`
        : 'Prompt is direct with zero conversational filler phrases.',
      cueToInsert: undefined
    },
    {
      id: 'high_density',
      label: 'Information density',
      weight: 35,
      passed: wordCount >= 10 && wordCount <= 800,
      tip: wordCount < 10
        ? 'Prompt is very short—add key constraints or expected deliverable.'
        : wordCount > 800
          ? 'Consider splitting into a Prompt Chain or Context Pack to keep context focused.'
          : 'Word count is balanced for high signal-to-noise ratio.',
      cueToInsert: undefined
    },
    {
      id: 'delimiter_hygiene',
      label: 'Clean delimiter hygiene',
      weight: 25,
      passed: hasStructure && !hasMixed,
      tip: hasMixed
        ? 'Standardize on either Markdown headings or XML tags instead of mixing both.'
        : 'Use consistent Markdown headings or XML delimiters to separate instructions from data.',
      cueToInsert: hasMixed ? undefined : '\n\n### Task\n- Specify exact deliverable\n- Follow constraints'
    }
  ];

  const totalWeight = checks.reduce((sum, c) => sum + c.weight, 0);
  let earned = checks.filter(c => c.passed).reduce((sum, c) => sum + c.weight, 0);

  if (fluffFound.length > 1) {
    earned = Math.max(0, earned - (fluffFound.length - 1) * 10);
  }

  const score = totalWeight > 0 ? Math.round((earned / totalWeight) * 100) : 0;

  return {
    score: clean ? score : 0,
    grade: calculateGrade(clean ? score : 0),
    checks,
    fluffFound,
    estimatedTokens,
    wordCount
  };
}

/**
 * Perform complete multi-dimensional 2026 rubric evaluation.
 * @param {string} text
 */
export function evaluateRubric(text) {
  const clean = String(text ?? '').trim();
  const lint = lintPrompt2026(clean);
  const clarity = evaluateClarity(clean);
  const constraints = evaluateConstraints(clean, lint);
  const efficiency = evaluateEfficiency(clean, lint);

  // Weighted average: Clarity 40%, Constraints 35%, Efficiency 25%
  const overallScore = clean
    ? Math.round(clarity.score * 0.4 + constraints.score * 0.35 + efficiency.score * 0.25)
    : 0;

  const recommendations = [];

  for (const check of clarity.checks) {
    if (!check.passed) {
      recommendations.push({
        dimension: 'clarity',
        severity: check.weight >= 25 ? 'high' : 'medium',
        title: check.label,
        tip: check.tip,
        cueToInsert: check.cueToInsert
      });
    }
  }

  for (const check of constraints.checks) {
    if (!check.passed) {
      recommendations.push({
        dimension: 'constraints',
        severity: check.weight >= 25 ? 'high' : 'medium',
        title: check.label,
        tip: check.tip,
        cueToInsert: check.cueToInsert
      });
    }
  }

  for (const check of efficiency.checks) {
    if (!check.passed) {
      recommendations.push({
        dimension: 'efficiency',
        severity: check.weight >= 30 ? 'high' : 'low',
        title: check.label,
        tip: check.tip,
        cueToInsert: check.cueToInsert
      });
    }
  }

  return {
    overallScore,
    grade: calculateGrade(overallScore),
    clarity,
    constraints,
    efficiency,
    lint,
    recommendations
  };
}

/**
 * Remove identified conversational fluff and legacy clutter from text cleanly.
 * @param {string} text
 * @returns {string}
 */
export function stripFluff(text) {
  let result = stripLegacyClutter(text).cleaned;
  for (const item of FLUFF_PATTERNS) {
    const cloned = new RegExp(item.pattern.source, item.pattern.flags);
    result = result.replace(cloned, '');
  }
  return result
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n/g, '\n\n')
    .trim();
}
