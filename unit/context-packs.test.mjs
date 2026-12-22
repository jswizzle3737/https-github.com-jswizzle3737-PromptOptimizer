import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTEXT_PACK_LIMITS,
  normalizeContextPackTag,
  validateContextPack,
  formatAttachedContextPacks,
  mergeImportedContextPacks
} from '../shared/context-packs.js';
import { validateBackupPayload } from '../shared/library.js';
import {
  SCHEMA_LIMITS,
  buildUserProfilePayload,
  buildContextPackPayload,
  mergeContextPacks,
  applyTombstones
} from '../shared/firebase-schema.js';
import { createFirebaseSync } from '../shared/firebase-sync.js';

const SERVER_TS = { __serverTimestamp: true };

test('normalizeContextPackTag and validateContextPack enforce limits and defaults', () => {
  assert.equal(normalizeContextPackTag('  @TS / Strict Mode!  '), 'ts-strict-mode');
  assert.equal(normalizeContextPackTag('@@@'), 'general');

  const ok = validateContextPack({
    name: '  TypeScript Strict  ',
    tag: 'TS_Strict',
    content: 'Use strict TS and explicit return types.'
  });
  assert.equal(ok.name, 'TypeScript Strict');
  assert.equal(ok.tag, 'ts_strict');

  assert.throws(() => validateContextPack({ name: '   ', content: 'Body' }), /name/i);
  assert.throws(() => validateContextPack({ name: 'Valid', content: '   ' }), /content/i);

  const clamped = validateContextPack({
    name: 'Valid',
    content: 'x'.repeat(CONTEXT_PACK_LIMITS.CONTENT_MAX + 250)
  });
  assert.equal(clamped.content.length, CONTEXT_PACK_LIMITS.CONTENT_MAX);
});

test('formatAttachedContextPacks renders clean XML blocks and skips empty packs', () => {
  const packs = [
    { id: 'p1', name: 'TypeScript', tag: 'ts', content: '   ' },
    { id: 'p2', name: 'Legal Review', tag: 'legal', content: 'Flag uncapped indemnity.' }
  ];
  const block = formatAttachedContextPacks(packs);
  assert.match(block, /<context_pack name="Legal Review" tag="legal">/);
  assert.match(block, /Flag uncapped indemnity\./);
  assert.doesNotMatch(block, /TypeScript/);
  assert.equal(formatAttachedContextPacks([]), '');
});

test('mergeImportedContextPacks supports merge and replace modes and respects max limit', () => {
  const existing = [
    { id: 'p1', name: 'Old Stack', tag: 'stack', content: 'v1', updatedAt: 100 },
    { id: 'p2', name: 'Local Only', tag: 'local', content: 'keep', updatedAt: 200 }
  ];
  const incoming = [
    { id: 'p1', name: 'New Stack', tag: 'stack', content: 'v2', updatedAt: 300 },
    { id: 'p3', name: 'Imported', tag: 'imp', content: 'added', updatedAt: 250 }
  ];

  const merged = mergeImportedContextPacks(existing, incoming, { mode: 'merge' });
  assert.equal(merged.packs.length, 3);
  assert.equal(merged.added, 1);
  assert.equal(merged.updated, 1);
  assert.equal(merged.packs.find(p => p.id === 'p1')?.name, 'New Stack');

  const replaced = mergeImportedContextPacks(existing, incoming, { mode: 'replace' });
  assert.equal(replaced.packs.length, 2);
  assert.deepEqual(replaced.packs.map(p => p.id), ['p1', 'p3']);
});

test('validateBackupPayload accepts and sanitizes contextPacks backups', () => {
  const parsed = validateBackupPayload({
    app: 'PromptOptimizer',
    schemaVersion: 3,
    contextPacks: [
      { id: 'cp_1', name: 'Prod Stack', tag: '@Prod Stack', content: 'Node 22 + React 19', updatedAt: 1234 },
      { id: 'cp_bad', name: '', content: '' }
    ]
  });
  assert.equal(parsed.contextPacks.length, 1);
  assert.equal(parsed.contextPacks[0].tag, 'prod-stack');
  assert.equal(parsed.contextPacks[0].content, 'Node 22 + React 19');
});

test('buildContextPackPayload, mergeContextPacks, and applyTombstones keep schemas in sync', () => {
  const payload = buildContextPackPayload('user_1', {
    name: 'N'.repeat(120),
    tag: 'TAG_'.repeat(20),
    content: 'C'.repeat(5000),
    updatedAt: 500
  }, { isNew: true, serverTime: SERVER_TS });

  assert.equal(payload.uid, 'user_1');
  assert.equal(payload.name.length, SCHEMA_LIMITS.CONTEXT_PACK_NAME_MAX);
  assert.ok(payload.tag.length <= SCHEMA_LIMITS.CONTEXT_PACK_TAG_MAX);
  assert.equal(payload.content.length, SCHEMA_LIMITS.CONTEXT_PACK_CONTENT_MAX);

  const merged = mergeContextPacks(
    [{ id: 'p1', name: 'Local Old', tag: 'old', content: 'v1', updatedAt: 100 }],
    [{ id: 'p1', name: 'Cloud New', tag: 'new', content: 'v2', clientUpdatedAt: 200 }]
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].name, 'Cloud New');

  const filtered = applyTombstones({
    contextPacks: merged,
    tombstones: [{ entityType: 'contextPack', entityId: 'p1', deletedAt: 250 }]
  });
  assert.equal(filtered.contextPacks.length, 0);

  const revived = applyTombstones({
    contextPacks: [{ id: 'p1', name: 'Revived', tag: 'rev', content: 'v3', updatedAt: 300 }],
    tombstones: [{ entityType: 'contextPack', entityId: 'p1', deletedAt: 250 }]
  });
  assert.equal(revived.contextPacks.length, 1);
});

test('createFirebaseSync syncAll pushes, merges, and tombstone-deletes contextPacks', async () => {
  const store = new Map();
  const keyOf = parts => parts.join('/');
  const mockUser = { uid: 'user_cp', email: 'cp@example.com', displayName: 'Pack User', photoURL: '', emailVerified: true };

  const mockSdk = {
    db: { _mock: true },
    auth: { currentUser: mockUser },
    serverTimestamp: () => SERVER_TS,
    doc: (_db, ...parts) => ({ path: keyOf(parts) }),
    collection: (_db, ...parts) => ({ path: keyOf(parts) }),
    query: col => ({ col }),
    limit: () => ({}),
    where: () => ({}),
    getDoc: async ref => ({
      exists: () => store.has(ref.path),
      data: () => store.get(ref.path)
    }),
    setDoc: async (ref, data) => { store.set(ref.path, data); },
    deleteDoc: async ref => { store.delete(ref.path); },
    getDocs: async q => {
      const prefix = q.col.path + '/';
      const docs = [];
      for (const [k, v] of store.entries()) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        if (rest.includes('/')) continue;
        docs.push({ id: rest, data: () => v });
      }
      return { docs };
    }
  };

  store.set('users/user_cp', buildUserProfilePayload(mockUser, { isNew: true, serverTime: SERVER_TS }));
  store.set('users/user_cp/contextPacks/cloud_cp1', buildContextPackPayload('user_cp', {
    name: 'Cloud Brand Voice',
    tag: 'brand',
    content: 'Concise, executive tone.',
    updatedAt: 500
  }, { isNew: true, serverTime: SERVER_TS }));
  store.set('users/user_cp/contextPacks/deleted_cp', buildContextPackPayload('user_cp', {
    name: 'Obsolete Pack',
    tag: 'old',
    content: 'Should be deleted by tombstone.',
    updatedAt: 400
  }, { isNew: true, serverTime: SERVER_TS }));

  const sync = createFirebaseSync(mockSdk);
  let savedPacks = [];

  const report = await sync.syncAll({
    user: mockUser,
    direction: 'both',
    localState: {
      settings: { theme: 'dark' },
      library: [],
      frameworks: [],
      history: [],
      chains: [],
      contextPacks: [
        { id: 'local_cp1', name: 'Local Repo Rules', tag: 'repo', content: 'Strict TypeScript + node:test', createdAt: 600, updatedAt: 600 }
      ],
      tombstones: [
        { entityType: 'contextPack', entityId: 'deleted_cp', deletedAt: 700 }
      ]
    },
    writeLocal: {
      saveSettings: async () => {},
      saveLibrary: async () => {},
      saveFrameworks: async () => {},
      saveHistory: async () => {},
      saveChains: async () => {},
      saveContextPacks: async items => { savedPacks = items; },
      saveTombstones: async () => {}
    }
  });

  assert.equal(report.counts.contextPacks, 2);
  assert.equal(report.counts.pushedContextPacks, 1);
  assert.deepEqual(savedPacks.map(p => p.id).sort(), ['cloud_cp1', 'local_cp1']);
  assert.equal(store.has('users/user_cp/contextPacks/local_cp1'), true);
  assert.equal(store.has('users/user_cp/contextPacks/deleted_cp'), false);
});
