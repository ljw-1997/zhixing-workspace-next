import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const [inventory, component, queue] = await Promise.all([
  read('../src/services/cloudMediaRepository.ts'),
  read('../src/components/settings/CloudMediaInventory.vue'),
  read('../src/domain/media/media-reconciliation-queue.mjs'),
]);

test('cloud inventory reads owner-scoped Vue media reconciliation queue entries', () => {
  assert.match(inventory, /readMediaReconciliationQueue\(window\.localStorage, ownerId\)/);
  assert.match(inventory, /parsePrivateMediaReference\(entry\.reference\)/);
  assert.match(inventory, /parsed\.ownerId !== ownerId/);
  assert.match(inventory, /pendingReconciliationPaths\.add\(parsed\.path\)/);
  assert.match(inventory, /pendingReconciliationEntries/);
  assert.match(inventory, /pendingReconciliationPresentObjects/);
  assert.match(inventory, /pendingReconciliationMissingObjects/);
  assert.match(queue, /readMediaReconciliationQueue/);
});

test('an unreadable or malformed Vue queue makes the entire reference scan incomplete', () => {
  assert.match(inventory, /新版媒体待核验队列无法完整读取/);
  assert.match(inventory, /reconciliationQueueReadable = false/);
  assert.match(inventory, /const scanComplete = issues\.length === 0/);
  assert.match(inventory, /pendingReconciliationEntries: reconciliationQueueReadable \?/);
});

test('inventory UI distinguishes legacy GC queue from Vue reconciliation queue', () => {
  assert.match(component, /旧版同步模块的待清理队列/);
  assert.match(component, /新版媒体待核验队列/);
  assert.match(component, /entry\.pendingReconciliation/);
  assert.match(component, /pendingReconciliationMissingObjects/);
});

test('queue visibility is strictly read-only and never clears candidate records or objects', () => {
  assert.doesNotMatch(inventory, /\.remove\s*\(|\.upload\s*\(|\.move\s*\(/);
  assert.doesNotMatch(component, /<(?:button|a)\\b[^>]*>[^<]*(?:删除|清理)/i);
  assert.doesNotMatch(component, /@click=\"[^\"]*(?:remove|delete|cleanup|clear)/i);
  assert.match(component, /不会清除队列或删除对象/);
});
