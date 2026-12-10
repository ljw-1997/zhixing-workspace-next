import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeMediaInventory } from '../src/domain/media/media-utils.mjs';

const localA = 'indexeddb-media://550e8400-e29b-41d4-a716-446655440000';
const localB = 'indexeddb-media://550e8400-e29b-41d4-a716-446655440001';
const localMissing = 'indexeddb-media://550e8400-e29b-41d4-a716-446655440002';
const cloud = 'supabase-storage://knowledge-media/550e8400-e29b-41d4-a716-446655440000/manual.pdf';

test('summarizes local media counts, sizes, and repeated references', () => {
  const result = summarizeMediaInventory({
    records: [
      { reference: localA, name: 'image.png', type: 'image/png', size: 120 },
      { reference: localB, name: 'notes.pdf', type: 'application/pdf', size: 880 },
    ],
    localReferences: [localA, localA],
    cloudReferences: [cloud, cloud],
  });
  assert.equal(result.totalItems, 2);
  assert.equal(result.totalBytes, 1000);
  assert.equal(result.referencedItems, 1);
  assert.equal(result.unreferencedItems, 1);
  assert.equal(result.cloudReferenceCount, 1);
  assert.equal(result.entries[0].referenceCount, 2);
  assert.equal(result.entries[1].reviewAsUnused, true);
});

test('does not classify any local file as unused when reference scan is incomplete', () => {
  const result = summarizeMediaInventory({
    records: [{ reference: localA, size: 1 }, { reference: localB, size: 2 }],
    localReferences: [localA],
    scanComplete: false,
  });
  assert.equal(result.scanComplete, false);
  assert.equal(result.referencedItems, 1);
  assert.equal(result.unreferencedItems, 0);
  assert.equal(result.entries[1].reviewAsUnused, false);
});

test('reports referenced files missing from local IndexedDB', () => {
  const result = summarizeMediaInventory({
    records: [{ reference: localA, size: 1 }],
    localReferences: [localA, localMissing],
  });
  assert.deepEqual(result.missingLocalReferences, [localMissing]);
});

test('rejects duplicate local media records instead of silently hiding corruption', () => {
  assert.throws(() => summarizeMediaInventory({
    records: [{ reference: localA }, { reference: localA }],
  }), /重复引用/);
});

test('rejects malformed inventory arguments', () => {
  assert.throws(() => summarizeMediaInventory({ records: 'not-an-array' }), /参数格式无效/);
});
