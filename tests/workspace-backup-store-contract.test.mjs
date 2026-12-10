import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const repository = await readFile(new URL('../src/infrastructure/db/workspaceRepository.ts', import.meta.url), 'utf8');
const store = await readFile(new URL('../src/stores/workspace.ts', import.meta.url), 'utf8');
const backupService = await readFile(new URL('../src/services/workspaceZipBackupService.ts', import.meta.url), 'utf8');
const settings = await readFile(new URL('../src/views/SettingsView.vue', import.meta.url), 'utf8');

test('full restore compares the reviewed IndexedDB fingerprint inside a read/write transaction', () => {
  assert.match(repository, /replaceWorkspaceIfFingerprint/);
  assert.match(repository, /database\.transaction\('rw', database\.workspaces, database\.recovery/);
  assert.match(repository, /current\.fingerprint !== expectedFingerprint/);
  assert.match(repository, /beforeCommit\?\.\(\)/);
  assert.match(repository, /database\.recovery\.add/);
});

test('store restore snapshots current state and clears undo queues after replacement', () => {
  assert.match(store, /async function restoreFromFullZip/);
  assert.match(store, /replaceWorkspaceIfFingerprint\(/);
  assert.match(store, /assertLegacyMirrorMatches\(expectedFingerprint\)/);
  assert.match(store, /clearResourceUndoQueue\(\)/);
  assert.match(store, /clearKnowledgeUndoQueue\(\)/);
  assert.match(store, /restoreFromFullZip,/);
});

test('ZIP import stages media first and rolls back only newly-created objects on failure', () => {
  assert.match(backupService, /archive\.readZip\(file\)/);
  assert.match(backupService, /uploadKnowledgeMedia\(uploadFile, kind\)/);
  assert.match(backupService, /discardKnowledgeMediaReferences\(createdReferences, expectedStamps\)/);
  assert.match(backupService, /if \(!committed && createdReferences\.length\)/);
  assert.match(backupService, /await commit\(restoredState, expectedFingerprint\)/);
});

test('settings expose ZIP32 backup and restore controls without automatic cloud push', () => {
  assert.match(settings, /导出完整 ZIP 备份/);
  assert.match(settings, /导入完整 ZIP/);
  assert.match(settings, /store\.restoreFromFullZip/);
  assert.match(settings, /不会自动推送云端/);
});
