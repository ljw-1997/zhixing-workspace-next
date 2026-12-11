import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('Vue blocks ordinary routes while recovery protection is active', async () => {
  const app = await read('../src/App.vue');
  assert.match(app, /RecoveryRequiredView v-if="store\.recoveryRequired"/);
  assert.match(app, /<RouterView \/>/);
  assert.match(app, /v-if="!store\.recoveryRequired" class="app-global-search"/);
});

test('recovery mode reads and exports the raw original snapshot before destructive reset', async () => {
  const view = await read('../src/views/RecoveryRequiredView.vue');
  const store = await read('../src/stores/workspace.ts');
  const repository = await read('../src/infrastructure/db/workspaceRepository.ts');
  assert.match(view, /listRecoverySnapshots\(\)/);
  assert.match(view, /row\.source === 'legacy-localStorage'/);
  assert.match(view, /row\.reason === store\.error/);
  assert.match(view, /URL\.createObjectURL\(blob\)/);
  assert.match(view, /originalExported\.value = true/);
  assert.match(view, /!originalExported/);
  assert.match(view, /下载原始本地数据/);
  assert.match(store, /async function resetDamagedWorkspace\(originalExported: boolean\)/);
  assert.match(store, /if \(!originalExported\)/);
  assert.match(store, /replaceWorkspaceIfFingerprint\(/);
  assert.match(repository, /export async function listRecoverySnapshots\(/);
});

test('recovery mode accepts ZIP and JSON backup import without syncing the cloud automatically', async () => {
  const view = await read('../src/views/RecoveryRequiredView.vue');
  const store = await read('../src/stores/workspace.ts');
  assert.match(view, /restoreWorkspaceZipBackup\(/);
  assert.match(view, /store\.restoreFromFullZip\(state, reviewedFingerprint\)/);
  assert.match(view, /await store\.restoreJsonFromRecovery\(await file\.text\(\)\)/);
  assert.match(view, /acknowledgeExternalWorkspaceImport\(\)/);
  assert.match(view, /云端工作区未自动更改/);
  assert.match(store, /recoveryRequired\.value = false/);
  assert.match(store, /async function restoreJsonFromRecovery\(text: string\)/);
  assert.match(store, /parseWorkspaceBackup\(text\)/);
  assert.match(store, /replaceWorkspaceIfFingerprint\(/);
  assert.match(store, /mirrorLegacyWorkspace\(row\.state\)/);
});

test('damaged workspace reset uses the current IndexedDB fingerprint and preserves existing recovery records', async () => {
  const store = await read('../src/stores/workspace.ts');
  const start = store.indexOf('async function resetDamagedWorkspace(');
  const end = store.indexOf('async function resetWorkspace(', start);
  assert.ok(start >= 0 && end > start);
  const handler = store.slice(start, end);
  assert.match(handler, /const baseline = await getWorkspaceRow\(\)/);
  assert.match(handler, /baseline\?\.fingerprint \?\? null/);
  assert.match(handler, /replaceWorkspaceIfFingerprint\(/);
  assert.match(handler, /用户下载原始恢复数据后/);
  assert.match(handler, /recoveryRequired\.value = false/);
  assert.doesNotMatch(handler, /database\.recovery\.clear\(/);
});
