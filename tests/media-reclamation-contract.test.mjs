import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('local reclamation requires two complete inventories and additional protected-reference scans', async () => {
  const service = await read('../src/services/mediaReclamationService.ts');
  assert.equal((service.match(/inspectMediaRepository\(\)/g) || []).length, 2);
  assert.equal((service.match(/collectAdditionalProtectedMediaReferences\(\)/g) || []).length, 2);
  assert.match(service, /if \(!first\.scanComplete\)/);
  assert.match(service, /if \(!second\.scanComplete\)/);
  assert.match(service, /LOCAL_MEDIA_RECLAMATION_GRACE_MS = 60_000/);
  assert.match(service, /current\.lastReferencedAt !== candidate\.lastReferencedAt/);
  assert.match(service, /store\.deleteManyIf\(/);
  assert.match(service, /isProtectedByCurrentBrowserState\(reference\)/);
});

test('local deletion guard includes legacy mirror, Undo queues, cross-tab leases and active editors', async () => {
  const service = await read('../src/services/mediaReclamationService.ts');
  assert.match(service, /embedded-lab-workspace-v1/);
  assert.match(service, /zhixing-workspace-next\.knowledge-delete-undo\.v1/);
  assert.match(service, /embedded-lab-delete-undo-v2/);
  assert.match(service, /embedded-lab-delete-undo-v1/);
  assert.match(service, /embedded-lab-media-lease-v1:/);
  assert.match(service, /\[data-rich-editor\]/);
  assert.match(service, /fail closed/);
});

test('removed media is queued after committed workspace mutations and whole-workspace replacements', async () => {
  const store = await read('../src/stores/workspace.ts');
  assert.match(store, /reconcileRemovedWorkspaceMedia\(previousWorkspace, row\.state\)/);
  assert.match(store, /function reconcileRemovedWorkspaceMedia/);
  assert.match(store, /function expireKnowledgeUndoEntry/);
  assert.match(store, /expired\.forEach\(\(entry\) => queueRemovedNoteMedia\(entry\.note\.content\)\)/);
  assert.match(store, /removedEntries\.forEach\(\(entry\) => queueRemovedNoteMedia\(entry\.note\.content\)\)/);
});

test('cloud cleanup intent is persisted but this service never deletes remote Storage objects', async () => {
  const service = await read('../src/services/mediaReclamationService.ts');
  assert.match(service, /enqueueLegacyCleanupQueueReferences/);
  assert.doesNotMatch(service, /storage\.from\([^)]*\)\.remove\(/);
  assert.doesNotMatch(service, /flushPendingStorageGc/);
});

test('Settings describes current local and manual cloud cleanup behavior without stale retention claims', async () => {
  const settings = await read('../src/views/SettingsView.vue');
  assert.match(settings, /本地附件安全回收和云端待清理队列写入/);
  assert.match(settings, /云端 Storage 对象不会后台自动删除/);
  assert.match(settings, /双重扫描和删除后复核/);
  assert.doesNotMatch(settings, /24 小时保护期/);
});
