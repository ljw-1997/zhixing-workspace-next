import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLOUD_MEDIA_PAGE_SIZE,
  MAX_CLOUD_MEDIA_FOLDER_DEPTH,
  MAX_CLOUD_MEDIA_SCAN_OBJECTS,
  MAX_CLOUD_MEDIA_SCAN_ENTRIES,
  buildOwnedStoragePath,
  collectRichMediaReferenceCandidates,
  isSafeStoragePathSegment,
  normalizeOwnedStoragePath,
  summarizeCloudMediaInventory,
} from '../src/domain/media/cloud-media-utils.mjs';

const OWNER = '3b241101-e2bb-4255-8caf-4136c566a962';

const object = (path, size = 12, extra = {}) => ({
  ownerId: OWNER,
  path,
  name: path.split('/').at(-1),
  size,
  ...extra,
});

test('Storage traversal bounds are explicit and conservative', () => {
  assert.equal(CLOUD_MEDIA_PAGE_SIZE, 100);
  assert.equal(MAX_CLOUD_MEDIA_SCAN_OBJECTS, 200000);
  assert.equal(MAX_CLOUD_MEDIA_SCAN_ENTRIES, 250000);
  assert.equal(MAX_CLOUD_MEDIA_FOLDER_DEPTH, 8);
});

test('raw rich-text media candidates retain malformed stable URIs for fail-closed checks', () => {
  const html = '<img src="https://example.com/external.png"><img data-media-ref="supabase-storage://knowledge-media/not-a-uuid/bad/path">';
  assert.deepEqual(collectRichMediaReferenceCandidates(html), [
    'https://example.com/external.png',
    'supabase-storage://knowledge-media/not-a-uuid/bad/path',
  ]);
});

test('safe path segments reject separators, traversal and control characters', () => {
  assert.equal(isSafeStoragePathSegment('image-01.png'), true);
  assert.equal(isSafeStoragePathSegment('.hidden'), true);
  for (const value of ['', '.', '..', '../x', 'x/y', 'x\\y', 'x\u0000y', 'a'.repeat(256)]) {
    assert.equal(isSafeStoragePathSegment(value), false, String(value));
  }
});

test('owned storage paths must stay inside the exact owner folder', () => {
  assert.equal(normalizeOwnedStoragePath(OWNER, `${OWNER}/media/a.png`), `${OWNER}/media/a.png`);
  assert.equal(normalizeOwnedStoragePath(OWNER, `${OWNER}-other/a.png`), null);
  assert.equal(normalizeOwnedStoragePath(OWNER, `${OWNER}/../other/a.png`), null);
  const deepPath = [OWNER, ...Array.from({ length: 8 }, (_, index) => `folder${index}`), 'a.png'].join('/');
  assert.equal(normalizeOwnedStoragePath(OWNER, deepPath), deepPath);
  assert.equal(normalizeOwnedStoragePath(OWNER, `someone-else/a.png`), null);
  assert.equal(normalizeOwnedStoragePath('not-a-uuid', `${OWNER}/a.png`), null);
  assert.equal(buildOwnedStoragePath(OWNER, OWNER, 'a.png'), `${OWNER}/a.png`);
  assert.equal(buildOwnedStoragePath(OWNER, `${OWNER}/media`, 'a.png'), `${OWNER}/media/a.png`);
  assert.equal(buildOwnedStoragePath(OWNER, OWNER, '../a.png'), null);
});

test('inventory counts unique referenced objects and bytes', () => {
  const report = summarizeCloudMediaInventory({
    objects: [object(`${OWNER}/a.png`, 12), object(`${OWNER}/b.pdf`, 100)],
    referenceCounts: new Map([[`${OWNER}/a.png`, 3]]),
    scanComplete: true,
  });
  assert.equal(report.totalObjects, 2);
  assert.equal(report.totalBytes, 112);
  assert.equal(report.referencedObjects, 1);
  assert.equal(report.referencedBytes, 12);
  assert.equal(report.reviewAsUnusedObjects, 1);
  assert.equal(report.entries[0].referenceCount, 3);
});

test('an incomplete reference scan never creates unused candidates', () => {
  const report = summarizeCloudMediaInventory({
    objects: [object(`${OWNER}/a.png`, 12), object(`${OWNER}/b.pdf`, 100)],
    referenceCounts: new Map([[`${OWNER}/a.png`, 1]]),
    scanComplete: false,
  });
  assert.equal(report.referencedObjects, 1);
  assert.equal(report.reviewAsUnusedObjects, 0);
  assert.equal(report.entries.every((entry) => entry.reviewAsUnused === false), true);
});

test('invalid owner paths, duplicate paths and invalid sizes fail closed', () => {
  assert.throws(() => summarizeCloudMediaInventory({
    objects: [object(`${OWNER}/../secret.bin`)], referenceCounts: new Map(), scanComplete: true,
  }));
  assert.throws(() => summarizeCloudMediaInventory({
    objects: [object(`${OWNER}/same.png`), object(`${OWNER}/same.png`)], referenceCounts: new Map(), scanComplete: true,
  }));
  assert.throws(() => summarizeCloudMediaInventory({
    objects: [object(`${OWNER}/bad.png`, -1)], referenceCounts: new Map(), scanComplete: true,
  }));
  assert.throws(() => summarizeCloudMediaInventory({
    objects: [], referenceCounts: {}, scanComplete: true,
  }));
});


import {
  MAX_CLOUD_MEDIA_CLEANUP_BATCH_SIZE,
  isEligibleCloudMediaCleanupCandidate,
  isSameCloudMediaCleanupCandidate,
  selectCloudMediaCleanupBatch,
  LEGACY_PENDING_STORAGE_GC_PREFIX,
  removeVerifiedLegacyCleanupQueuePaths,
} from '../src/domain/media/cloud-media-utils.mjs';

const cleanupNow = Date.parse('2026-12-11T12:00:00.000Z');
const oldCleanupEntry = (extra = {}) => ({
  path: `${OWNER}/old-attachment.pdf`,
  size: 4096,
  createdAt: '2026-12-09T00:00:00.000Z',
  updatedAt: '2026-12-09T00:00:00.000Z',
  referenced: false,
  referenceCount: 0,
  reviewAsUnused: true,
  pendingCleanup: false,
  pendingReconciliation: false,
  ...extra,
});

test('manual cleanup makes complete-scan orphans eligible immediately without age-based retention', () => {
  assert.equal(isEligibleCloudMediaCleanupCandidate(oldCleanupEntry()), true);
  assert.equal(isEligibleCloudMediaCleanupCandidate(oldCleanupEntry({ pendingCleanup: true })), true);
  assert.equal(isEligibleCloudMediaCleanupCandidate(oldCleanupEntry({
    updatedAt: '2026-12-11T11:59:59.000Z',
  })), true);
  assert.equal(isEligibleCloudMediaCleanupCandidate(oldCleanupEntry({
    createdAt: candidate.createdAt,
    updatedAt: candidate.updatedAt,
  })), false);
  assert.equal(isEligibleCloudMediaCleanupCandidate(oldCleanupEntry({ referenced: true })), false);
  assert.equal(isEligibleCloudMediaCleanupCandidate(oldCleanupEntry({ referenceCount: 1 })), false);
  assert.equal(isEligibleCloudMediaCleanupCandidate(oldCleanupEntry({ reviewAsUnused: false })), false);
  assert.equal(isEligibleCloudMediaCleanupCandidate(oldCleanupEntry({ pendingCleanup: null })), false);
  assert.equal(isEligibleCloudMediaCleanupCandidate(oldCleanupEntry({ pendingReconciliation: true })), false);
});

test('cleanup batches are capped at 100 and preserve Storage identity metadata', () => {
  const entries = Array.from({ length: 125 }, (_, index) => oldCleanupEntry({
    path: `${OWNER}/old-${index}.pdf`,
  }));
  const batch = selectCloudMediaCleanupBatch(entries, cleanupNow);
  assert.equal(MAX_CLOUD_MEDIA_CLEANUP_BATCH_SIZE, 100);
  assert.equal(batch.length, 100);
  assert.deepEqual(batch[0], {
    path: entries[0].path,
    size: entries[0].size,
    createdAt: entries[0].createdAt,
    updatedAt: entries[0].updatedAt,
  });
});

test('a candidate cannot be re-used after any Storage identity metadata changes', () => {
  const candidate = oldCleanupEntry();
  assert.equal(isSameCloudMediaCleanupCandidate(candidate, { ...candidate }), true);
  assert.equal(isSameCloudMediaCleanupCandidate(candidate, { ...candidate, size: 4097 }), false);
  assert.equal(isSameCloudMediaCleanupCandidate(candidate, { ...candidate, updatedAt: '2026-12-10T00:00:00.000Z' }), false);
  assert.equal(isSameCloudMediaCleanupCandidate(candidate, null), false);
});


test('only Storage-verified absent owner paths are removed from the legacy GC queue', () => {
  const key = LEGACY_PENDING_STORAGE_GC_PREFIX + OWNER;
  const values = new Map([[key, JSON.stringify([
    `${OWNER}/deleted-a.png`,
    { path: `${OWNER}/deleted-b.pdf`, retryAttempt: 3 },
    `${OWNER}/still-pending.png`,
  ])]]);
  const storage = {
    getItem: (name) => values.has(name) ? values.get(name) : null,
    setItem: (name, value) => values.set(name, value),
    removeItem: (name) => values.delete(name),
  };

  const result = removeVerifiedLegacyCleanupQueuePaths(storage, OWNER, [
    `${OWNER}/deleted-a.png`,
    `${OWNER}/deleted-b.pdf`,
  ]);
  assert.deepEqual(result, { removed: 2, remaining: 1 });
  assert.deepEqual(JSON.parse(values.get(key)), [`${OWNER}/still-pending.png`]);
});

test('a malformed or foreign legacy GC queue is left unchanged', () => {
  const key = LEGACY_PENDING_STORAGE_GC_PREFIX + OWNER;
  const values = new Map([[key, JSON.stringify([
    `${OWNER}/safe.png`,
    'someone-else/foreign.png',
  ])]]);
  const storage = {
    getItem: (name) => values.has(name) ? values.get(name) : null,
    setItem: (name, value) => values.set(name, value),
    removeItem: (name) => values.delete(name),
  };
  const before = values.get(key);
  assert.throws(
    () => removeVerifiedLegacyCleanupQueuePaths(storage, OWNER, [`${OWNER}/safe.png`]),
    /invalid or foreign path/,
  );
  assert.equal(values.get(key), before);
  assert.throws(() => removeVerifiedLegacyCleanupQueuePaths(storage, 'not-a-uuid', []), /owner UUID/);
});

test('resolved queue cleanup removes an empty owner queue and ignores unrelated paths', () => {
  const key = LEGACY_PENDING_STORAGE_GC_PREFIX + OWNER;
  const values = new Map([[key, JSON.stringify([`${OWNER}/done.png`])]]);
  const storage = {
    getItem: (name) => values.has(name) ? values.get(name) : null,
    setItem: (name, value) => values.set(name, value),
    removeItem: (name) => values.delete(name),
  };
  assert.deepEqual(
    removeVerifiedLegacyCleanupQueuePaths(storage, OWNER, [`${OWNER}/done.png`]),
    { removed: 1, remaining: 0 },
  );
  assert.equal(values.has(key), false);
  assert.deepEqual(removeVerifiedLegacyCleanupQueuePaths(storage, OWNER, [`${OWNER}/missing.png`]), {
    removed: 0,
    remaining: 0,
  });
});

test('Storage timestamps remain exact snapshot metadata but never impose an age requirement', () => {
  const candidate = oldCleanupEntry({
    createdAt: '2026-12-11T11:59:58.000Z',
    updatedAt: '2026-12-11T11:59:59.000Z',
  });
  assert.equal(isEligibleCloudMediaCleanupCandidate(candidate), true);
  assert.deepEqual(selectCloudMediaCleanupBatch([candidate]), [{
    path: candidate.path,
    size: candidate.size,
    createdAt: '',
    updatedAt: 'invalid',
  }]);
  assert.equal(isSameCloudMediaCleanupCandidate(candidate, { ...candidate }), true);
  assert.equal(isSameCloudMediaCleanupCandidate(candidate, {
    ...candidate,
    updatedAt: 'changed',
  }), false);
});
