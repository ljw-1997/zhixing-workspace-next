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
