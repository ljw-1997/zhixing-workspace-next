import test from 'node:test';
import assert from 'node:assert/strict';
import {
  enqueueMediaReconciliationReferences,
  readMediaReconciliationQueue,
  removeMediaReconciliationReferences,
} from '../src/domain/media/media-reconciliation-queue.mjs';
import { createPrivateMediaReference } from '../src/domain/media/private-media-utils.mjs';

class MemoryStorage {
  values = new Map();
  get length() { return this.values.size; }
  key(index) { return [...this.values.keys()][index] ?? null; }
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

const OWNER_A = '3b241101-e2bb-4255-8caf-4136c566a962';
const OWNER_B = '5b241101-e2bb-4255-8caf-4136c566a964';
const REF_A = createPrivateMediaReference(OWNER_A, '4b241101-e2bb-4255-8caf-4136c566a963.png');
const REF_B = createPrivateMediaReference(OWNER_A, '6b241101-e2bb-4255-8caf-4136c566a965.pdf');

test('media reconciliation queue is durable, owner-scoped, and idempotent', () => {
  const storage = new MemoryStorage();
  assert.equal(enqueueMediaReconciliationReferences(storage, OWNER_A, [REF_A, REF_B], 100), 2);
  assert.equal(enqueueMediaReconciliationReferences(storage, OWNER_A, [REF_A], 200), 0);
  assert.deepEqual(readMediaReconciliationQueue(storage, OWNER_A), [
    { reference: REF_A, enqueuedAt: 100 },
    { reference: REF_B, enqueuedAt: 100 },
  ]);
  assert.deepEqual(readMediaReconciliationQueue(storage, OWNER_B), []);
  assert.equal(removeMediaReconciliationReferences(storage, OWNER_A, [REF_A]), 1);
  assert.deepEqual(readMediaReconciliationQueue(storage, OWNER_A), [
    { reference: REF_B, enqueuedAt: 100 },
  ]);
});

test('per-object queue keys avoid replacing unrelated owner or object candidates', () => {
  const storage = new MemoryStorage();
  const refB = createPrivateMediaReference(OWNER_B, '7b241101-e2bb-4255-8caf-4136c566a966.png');
  enqueueMediaReconciliationReferences(storage, OWNER_A, [REF_A], 100);
  enqueueMediaReconciliationReferences(storage, OWNER_B, [refB], 200);
  enqueueMediaReconciliationReferences(storage, OWNER_A, [REF_B], 300);
  assert.equal(storage.length, 3);
  assert.equal(readMediaReconciliationQueue(storage, OWNER_A).length, 2);
  assert.equal(readMediaReconciliationQueue(storage, OWNER_B).length, 1);
});

test('queue rejects foreign-owner references and preserves malformed state for inspection', () => {
  const storage = new MemoryStorage();
  const foreign = createPrivateMediaReference(OWNER_B, '7b241101-e2bb-4255-8caf-4136c566a966.png');
  assert.throws(() => enqueueMediaReconciliationReferences(storage, OWNER_A, [foreign]), /其他用户/);
  storage.setItem('zhixing-workspace-next.private-media-reconcile.v1:' + OWNER_A + ':broken.png', '{');
  assert.throws(() => readMediaReconciliationQueue(storage, OWNER_A), /不是有效 JSON/);
  assert.throws(() => enqueueMediaReconciliationReferences(storage, OWNER_A, [REF_A]), /不是有效 JSON/);
  assert.equal(storage.getItem('zhixing-workspace-next.private-media-reconcile.v1:' + OWNER_A + ':broken.png'), '{');
});
