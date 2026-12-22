/**
 * 2026 Frontier Prompt Linter & Legacy Clutter Auto-Stripper.
 *
 * Identifies obsolete prompting anti-patterns that waste tokens or degrade
 * reasoning on 2026 frontier models (Gemini 4, GPT-6, Claude 5.5) and
 * provides deterministic one-click cleanup while preserving user constraints.
 */

import { estimateTokens } from './estimate.js';

const LEGACY_COT_PATTERNS = [
  /\b(?:let'?s\s+)?think\s+(?:carefully\s+)?step[- ]by[- ]step\b[.!:,]*/gi,
  /\bwork\s+through\s+(?:this|it|the problem)\s+step[- ]by[- ]step\b[.!:,]*/gi,
  /\bshow\s+your\s+(?:complete\s+)?chain[- ]of[- ]thought\b[.!:,]*/gi,
  /\btake\s+a\s+deep\s+breath\s+and\s+(?:work\s+on\s+this\s+)?(?:step[- ]by[- ]step)?\b[.!:,]*/gi
];

const SELF_CHECK_PATTERNS = [
  /\b(?:please\s+)?(?:double|triple)[- ]check\s+your\s+(?:work|answer|response|output)\b[^.\n]*[.!]*/gi,
  /\bmake\s+sure\s+you\s+check\s+everything\s+(?:carefully|thoroughly)\s+before\s+(?:answering|responding)\b[.!]*/gi
];

const SHOUTING_PATTERNS = [
  /\b(?:CRITICAL|EXTREMELY IMPORTANT|VERY IMPORTANT|MANDATORY RULE|MUST OBEY|DO NOT FAIL|NEVER EVER|UNDER NO CIRCUMSTANCES FAIL)\s*[!:]+/g,
  /\bYOU\s+MUST\s+(?:ALWAYS|NEVER)\b/g
];

const INFLATED_PERSONA_PATTERNS = [
  /\b(?:act\s+as|you\s+are)\s+an?\s+(?:world[- ]class|world[- ]renowned|10x|rockstar|ninja|genius[- ]level|legendary|elite\s+20[- ]year)\b[^.\n]*[.!]*/gi
];

const CONVERSATIONAL_FLUFF_PATTERNS = [
  { phrase: 'I would like you to', pattern: /\bi\s+would\s+like\s+you\s+to\b/gi },
  { phrase: 'Could you please kindly', pattern: /\bcould\s+you\s+(?:please\s+)?(?:kindly\s+)?/gi },
  { phrase: 'Please feel free to', pattern: /\bplease\s+feel\s+free\s+to\b/gi },
  { phrase: 'As an AI model', pattern: /\bas\s+an\s+(?:ai|language\s+model)\b,?/gi },
  { phrase: 'I need your help with', pattern: /\bi\s+need\s+your\s+help\s+with\b/gi },
  { phrase: 'Can you help me', pattern: /\bcan\s+you\s+(?:help\s+me\s+)?(?:to\s+)?/gi },
  { phrase: 'Hope you are doing well', pattern: /\bhope\s+you\s+(?:are\s+doing|find\s+this)\s+well\b[.!,]*/gi },
  { phrase: 'At your earliest convenience', pattern: /\bat\s+your\s+earliest\s+convenience\b[.!,]*/gi },
  { phrase: 'Basically / Essentially', pattern: /\b(?:basically|essentially),?\b/gi }
];

function collectMatches(text, patterns) {
  const found = [];
  for (const re of patterns) {
    const cloned = new RegExp(re.source, re.flags);
    for (const m of text.matchAll(cloned)) {
      const value = m[0].trim();
      if (value && !found.includes(value)) found.push(value);
    }
  }
  return found;
}

/**
 * Inspect whether a prompt mixes XML structural tags and Markdown headings
 * as competing top-level section delimiters.
 */
function hasMixedDelimiters(text) {
  const hasXmlSections = /<(?:context|task|objective|rules|constraints|instructions|output|format|role|examples?|input|data)>/i.test(text);
  const hasMarkdownHeadings = /(?:^|\n)#{1,3}\s+\S+/m.test(text);
  return hasXmlSections && hasMarkdownHeadings;
}

/**
 * Lint a prompt against 2026 frontier prompting best practices.
 * @param {string} text
 * @returns {{
 *   clean: boolean,
 *   errorCount: number,
 *   warningCount: number,
 *   estimatedClutterTokens: number,
 *   issues: Array<{
 *     id: string,
 *     severity: 'warning' | 'info',
 *     label: string,
 *     detail: string,
 *     autoFixable: boolean,
 *     matches: string[]
 *   }>
 * }}
 */
export function lintPrompt2026(text) {
  const cleanText = String(text ?? '').trim();
  if (!cleanText) {
    return { clean: true, errorCount: 0, warningCount: 0, estimatedClutterTokens: 0, issues: [] };
  }

  const issues = [];
  let clutterChars = 0;

  const cotMatches = collectMatches(cleanText, LEGACY_COT_PATTERNS);
  if (cotMatches.length) {
    clutterChars += cotMatches.join(' ').length;
    issues.push({
      id: 'legacy_cot',
      severity: 'warning',
      label: 'Legacy chain-of-thought phrase',
      detail: '2026 reasoning models think natively; manual "think step-by-step" incantations waste tokens and can reduce accuracy.',
      autoFixable: true,
      matches: cotMatches
    });
  }

  const selfCheckMatches = collectMatches(cleanText, SELF_CHECK_PATTERNS);
  if (selfCheckMatches.length) {
    clutterChars += selfCheckMatches.join(' ').length;
    issues.push({
      id: 'self_check_clutter',
      severity: 'warning',
      label: 'Vague self-check filler',
      detail: 'Generic "double-check your work" suffers from confirmation bias. Use explicit acceptance criteria or a separate read-only evaluator.',
      autoFixable: true,
      matches: selfCheckMatches
    });
  }

  const shoutingMatches = collectMatches(cleanText, SHOUTING_PATTERNS);
  if (shoutingMatches.length) {
    clutterChars += shoutingMatches.join(' ').length;
    issues.push({
      id: 'shouting_imperatives',
      severity: 'warning',
      label: 'ALL-CAPS shouting imperative',
      detail: 'Modern models over-trigger on aggressive ALL-CAPS warnings ("CRITICAL!", "YOU MUST"). State rules calmly and precisely.',
      autoFixable: true,
      matches: shoutingMatches
    });
  }

  const inflatedMatches = collectMatches(cleanText, INFLATED_PERSONA_PATTERNS);
  if (inflatedMatches.length) {
    clutterChars += inflatedMatches.join(' ').length;
    issues.push({
      id: 'invented_seniority',
      severity: 'warning',
      label: 'Inflated persona cliché',
      detail: 'Skip hype personas ("world-class 10x rockstar"). Define domain standards, constraints, and target deliverable instead.',
      autoFixable: true,
      matches: inflatedMatches
    });
  }

  if (hasMixedDelimiters(cleanText)) {
    issues.push({
      id: 'mixed_delimiters',
      severity: 'info',
      label: 'Mixed XML and Markdown sections',
      detail: 'Combining XML section tags and Markdown ### headings weakens instruction/data boundaries. Standardize on one delimiter style.',
      autoFixable: false,
      matches: ['<xml> + ### Heading']
    });
  }

  const fluffMatches = [];
  for (const item of CONVERSATIONAL_FLUFF_PATTERNS) {
    const cloned = new RegExp(item.pattern.source, item.pattern.flags);
    for (const m of cleanText.matchAll(cloned)) {
      const value = m[0].trim();
      if (value && !fluffMatches.includes(value)) fluffMatches.push(value);
    }
  }
  if (fluffMatches.length) {
    clutterChars += fluffMatches.join(' ').length;
    issues.push({
      id: 'conversational_fluff',
      severity: 'info',
      label: 'Conversational filler',
      detail: 'Direct imperatives save context tokens and sharpen instruction adherence.',
      autoFixable: true,
      matches: fluffMatches
    });
  }

  const warningCount = issues.filter(i => i.severity === 'warning').length;
  return {
    clean: issues.length === 0,
    errorCount: 0,
    warningCount,
    estimatedClutterTokens: clutterChars > 0 ? Math.max(1, estimateTokens('x'.repeat(clutterChars))) : 0,
    issues
  };
}

/**
 * Deterministically strip auto-fixable legacy clutter and conversational filler
 * without disturbing code blocks, {{variables}}, or substantive constraints.
 * @param {string} text
 * @returns {{ cleaned: string, removedCount: number, savedTokens: number }}
 */
export function stripLegacyClutter(text) {
  const original = String(text ?? '');
  if (!original.trim()) return { cleaned: '', removedCount: 0, savedTokens: 0 };

  // Protect fenced code blocks so code examples are never modified.
  const fences = [];
  let working = original.replace(/```[\s\S]*?```/g, block => {
    const idx = fences.length;
    fences.push(block);
    return `__PO_CODE_BLOCK_${idx}__`;
  });

  let removedCount = 0;

  const applyStrip = (patterns, replacer = '') => {
    for (const re of patterns) {
      const cloned = new RegExp(re.source, re.flags);
      working = working.replace(cloned, (...args) => {
        removedCount++;
        return typeof replacer === 'function' ? replacer(...args) : replacer;
      });
    }
  };

  applyStrip(LEGACY_COT_PATTERNS, '');
  applyStrip(SELF_CHECK_PATTERNS, '');
  applyStrip(INFLATED_PERSONA_PATTERNS, '');
  applyStrip(SHOUTING_PATTERNS, match => {
    if (/YOU\s+MUST\s+ALWAYS/i.test(match)) return 'Always';
    if (/YOU\s+MUST\s+NEVER/i.test(match)) return 'Never';
    return '';
  });
  for (const item of CONVERSATIONAL_FLUFF_PATTERNS) {
    const cloned = new RegExp(item.pattern.source, item.pattern.flags);
    working = working.replace(cloned, () => {
      removedCount++;
      return '';
    });
  }

  // Restore code blocks and tidy whitespace without mangling intentional line breaks.
  working = working
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^[ \t]+/gm, line => (line.startsWith('  ') ? line : ''))
    .replace(/^\s*[,;:]\s*/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  working = working.replace(/__PO_CODE_BLOCK_(\d+)__/g, (_, i) => fences[Number(i)] ?? '');

  // Drop orphaned leading conjunction left behind when an opening phrase was stripped
  // (e.g. "Could you please think step-by-step and refactor..." -> "Refactor...").
  if (removedCount > 0 && /^(?:and|so|then)\s+/i.test(working) && !/^(?:and|so|then)\b/i.test(original.trim())) {
    working = working.replace(/^(?:and|so|then)\s+/i, '');
  }

  // Capitalize first letter if stripping an opening phrase left a lowercase sentence start.
  if (working && /^[a-z]/.test(working) && /^[A-Z]/.test(original.trim())) {
    working = working[0].toUpperCase() + working.slice(1);
  }

  const savedTokens = Math.max(0, estimateTokens(original) - estimateTokens(working));
  return { cleaned: working, removedCount, savedTokens };
}
