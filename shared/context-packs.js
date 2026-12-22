/**
 * Reusable Context Packs — pure domain model, validation, formatting, merge helpers,
 * and Chrome extension storage helpers. Zero DOM or Firebase SDK dependencies.
 */

import { recordTombstone, removeTombstone } from './library.js';

export const CONTEXT_PACKS_KEY = 'promptcraft_context_packs';

export const CONTEXT_PACK_LIMITS = Object.freeze({
  MAX_PACKS: 30,
  NAME_MAX: 60,
  TAG_MAX: 24,
  CONTENT_MAX: 4000
});

export const STARTER_CONTEXT_PACKS = [
  {
    id: 'pack_ts_react',
    name: 'TypeScript / React',
    tag: 'frontend',
    content: [
      'Stack: TypeScript (strict), React 19, Vite, Tailwind CSS.',
      'Standards: Functional components, immutable state, no any, accessible semantics.',
      'Deliverable: Minimal diff with targeted unit test cases.'
    ].join('\n'),
    updatedAt: 1734000000000
  },
  {
    id: 'pack_api_backend',
    name: 'API & Backend Service',
    tag: 'backend',
    content: [
      'Stack: Node.js + TypeScript, REST/JSON APIs, parameterized queries & strict auth checks.',
      'Standards: Validate inputs at boundaries, structured error responses, never log secrets or PII.',
      'Verification: Include boundary, malformed-input, and unauthorized test cases.'
    ].join('\n'),
    updatedAt: 1734000000000
  },
  {
    id: 'pack_exec_legal',
    name: 'Executive & GC Review',
    tag: 'review',
    content: [
      'Audience: Executive leadership and General Counsel.',
      'Format: Bottom-line up front (BLUF), severity-ranked risk register (High / Medium / Low), concrete redlines.',
      'Constraint: Cite exact clause or metric; list missing facts instead of assuming.'
    ].join('\n'),
    updatedAt: 1734000000000
  }
];

/**
 * Sanitize a context pack tag (lowercase slug, defaults to "general").
 */
export function normalizeContextPackTag(raw) {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, CONTEXT_PACK_LIMITS.TAG_MAX) || 'general';
}

/**
 * Validate and normalize a ContextPack record.
 * Throws descriptive errors when required fields are empty.
 */
export function validateContextPack(input) {
  if (!input || typeof input !== 'object') {
    throw new Error('Context pack data is required.');
  }
  const name = String(input.name ?? '').trim().slice(0, CONTEXT_PACK_LIMITS.NAME_MAX);
  if (!name) throw new Error('Context pack name is required.');

  const content = String(input.content ?? '').trim().slice(0, CONTEXT_PACK_LIMITS.CONTENT_MAX);
  if (!content) throw new Error('Context pack content is required.');

  const tag = normalizeContextPackTag(input.tag);
  const now = Date.now();
  const rawId = String(input.id ?? '').trim().replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 128);
  const id = rawId || `pack_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const updatedAt = Number.isSafeInteger(input.updatedAt) && input.updatedAt >= 0 ? input.updatedAt : now;

  return { id, name, tag, content, updatedAt };
}

/**
 * Normalize a single pack safely, returning null if invalid.
 */
export function normalizeContextPack(raw) {
  try {
    return validateContextPack(raw);
  } catch {
    return null;
  }
}

/**
 * Sort context packs with most recently updated first, then alphabetical by name.
 */
export function sortContextPacks(packs = []) {
  return [...packs].sort(
    (a, b) => ((Number(b?.updatedAt) || 0) - (Number(a?.updatedAt) || 0))
      || String(a?.name || '').localeCompare(String(b?.name || ''))
  );
}

/**
 * Format attached context packs as structured XML blocks ready to prepend to a prompt.
 */
export function formatAttachedContextPacks(packs = []) {
  if (!Array.isArray(packs) || !packs.length) return '';
  return packs
    .filter(p => p && typeof p.content === 'string' && p.content.trim())
    .map(p => {
      const safeName = String(p.name || 'Context').replace(/"/g, "'");
      const safeTag = String(p.tag || 'general').replace(/"/g, "'");
      return `<context_pack name="${safeName}" tag="${safeTag}">\n${p.content.trim()}\n</context_pack>`;
    })
    .join('\n\n');
}

/**
 * Merge imported context packs into an existing list (supports 'merge' and 'replace').
 */
export function mergeImportedContextPacks(existing = [], incoming = [], { mode = 'merge' } = {}) {
  const cleanIncoming = [];
  const seenIncoming = new Set();
  for (const item of Array.isArray(incoming) ? incoming : []) {
    const valid = normalizeContextPack(item);
    if (!valid || seenIncoming.has(valid.id)) continue;
    seenIncoming.add(valid.id);
    cleanIncoming.push(valid);
  }

  if (mode === 'replace') {
    const next = sortContextPacks(cleanIncoming).slice(0, CONTEXT_PACK_LIMITS.MAX_PACKS);
    return { packs: next, added: next.length, updated: 0 };
  }

  const byId = new Map();
  for (const item of Array.isArray(existing) ? existing : []) {
    const valid = normalizeContextPack(item);
    if (valid) byId.set(valid.id, valid);
  }

  let added = 0;
  let updated = 0;
  for (const pack of cleanIncoming) {
    const prev = byId.get(pack.id);
    if (!prev) {
      byId.set(pack.id, pack);
      added += 1;
    } else if ((pack.updatedAt || 0) >= (prev.updatedAt || 0)) {
      byId.set(pack.id, pack);
      updated += 1;
    }
  }

  const merged = sortContextPacks([...byId.values()]).slice(0, CONTEXT_PACK_LIMITS.MAX_PACKS);
  return { packs: merged, added, updated };
}

/* --------------------------------------------------- Extension storage API */
function hasChromeLocalStorage() {
  return typeof chrome !== 'undefined' && Boolean(chrome?.storage?.local);
}

/**
 * Read saved context packs from chrome.storage.local (seeds starter packs if unset).
 * Safe to import in Node/web contexts where chrome.storage is absent.
 */
export async function getContextPacks() {
  if (!hasChromeLocalStorage()) return [];
  const data = await chrome.storage.local.get(CONTEXT_PACKS_KEY);
  const raw = data?.[CONTEXT_PACKS_KEY];
  if (raw === undefined) {
    return STARTER_CONTEXT_PACKS.map(p => ({ ...p }));
  }
  if (!Array.isArray(raw)) return [];
  const clean = [];
  for (const item of raw) {
    const valid = normalizeContextPack(item);
    if (valid) clean.push(valid);
  }
  return sortContextPacks(clean);
}

/**
 * Replace all saved context packs in chrome.storage.local after validation.
 */
export async function saveContextPacks(packs) {
  if (!Array.isArray(packs)) throw new Error('Invalid context packs payload.');
  const clean = [];
  const seen = new Set();
  for (const item of packs) {
    if (clean.length >= CONTEXT_PACK_LIMITS.MAX_PACKS) break;
    const valid = normalizeContextPack(item);
    if (!valid || seen.has(valid.id)) continue;
    seen.add(valid.id);
    clean.push(valid);
  }
  const sorted = sortContextPacks(clean);
  if (hasChromeLocalStorage()) {
    await chrome.storage.local.set({ [CONTEXT_PACKS_KEY]: sorted });
  }
  return sorted;
}

/**
 * Create or update a single context pack in chrome.storage.local.
 */
export async function upsertContextPack(input) {
  const existing = await getContextPacks();
  const prev = input?.id ? existing.find(p => p.id === input.id) : null;
  const now = Date.now();
  const valid = validateContextPack({
    ...(prev || {}),
    ...input,
    updatedAt: Math.max(now, (Number(prev?.updatedAt) || 0) + 1)
  });

  const idx = existing.findIndex(p => p.id === valid.id);
  if (idx >= 0) {
    existing[idx] = valid;
  } else {
    if (existing.length >= CONTEXT_PACK_LIMITS.MAX_PACKS) {
      throw new Error(`Up to ${CONTEXT_PACK_LIMITS.MAX_PACKS} context packs are supported. Delete one to make room.`);
    }
    existing.unshift(valid);
  }
  await saveContextPacks(existing);
  if (hasChromeLocalStorage()) {
    try { await removeTombstone('contextPack', valid.id); } catch {}
  }
  return valid;
}

/**
 * Delete a context pack by id and record a sync tombstone so deletion propagates via Firestore.
 */
export async function deleteContextPack(id) {
  const targetId = String(id || '').trim();
  if (!targetId) return false;
  const existing = await getContextPacks();
  const next = existing.filter(p => p.id !== targetId);
  if (next.length === existing.length) return false;
  await saveContextPacks(next);
  if (hasChromeLocalStorage()) {
    try { await recordTombstone('contextPack', targetId); } catch {}
  }
  return true;
}
