import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const settings = await readFile(new URL('../src/views/SettingsView.vue', import.meta.url), 'utf8');

test('a remote conflict offers an explicit and separately confirmed local-overwrite action', () => {
  assert.match(settings, /v-if="syncState\.remoteChanged && remoteRevision !== null && remoteRevision > 0"[^>]*@click="overwriteRemoteWithLocal"/);
  assert.match(settings, /确定用当前本机工作区覆盖云端 revision/);
  assert.match(settings, /建议先导出完整 ZIP 备份/);
  assert.match(settings, /syncState\.value\.remoteChanged/);
});

test('local overwrite is blocked by external changes, recovery state, and open drafts', () => {
  const start = settings.indexOf('async function overwriteRemoteWithLocal()');
  const end = settings.indexOf('async function pushLocal()', start);
  assert.ok(start >= 0 && end > start);
  const handler = settings.slice(start, end);
  assert.match(handler, /store\.legacyUpdateAvailable \|\| store\.recoveryRequired \|\| syncState\.value\.externalChange/);
  assert.match(handler, /hasActiveWorkspaceDraft\(\)/);
  assert.match(handler, /beginManualWorkspaceSync\(\)/);
  assert.match(handler, /endManualWorkspaceSync\(\)/);
});

test('local overwrite rechecks remote revision and local IndexedDB fingerprint before the CAS', () => {
  const start = settings.indexOf('async function overwriteRemoteWithLocal()');
  const end = settings.indexOf('async function pushLocal()', start);
  const handler = settings.slice(start, end);
  assert.match(handler, /fetchRemoteWorkspace\(\)/);
  assert.match(handler, /fetchRemoteWorkspaceRevision\(\)/);
  assert.match(handler, /fetchedRevision !== confirmedRevision \|\| confirmedRevision !== expectedRevision/);
  assert.match(handler, /workspaceFingerprint\(snapshot\)/);
  assert.match(handler, /durableBeforeCas\.fingerprint !== originalFingerprint/);
  assert.match(handler, /pushWorkspaceWithRetry\(prepared\.state, expectedRevision\)/);
  assert.match(handler, /result\.status === 'conflict'/);
  assert.match(handler, /acknowledgeLocalWorkspacePush\(/);
});

test('ordinary local push remains blocked on unresolved remote conflicts', () => {
  const start = settings.indexOf('async function pushLocal()');
  const end = settings.indexOf('async function exportBackup()', start);
  const handler = settings.slice(start, end);
  assert.match(handler, /syncState\.value\.externalChange \|\| syncState\.value\.remoteChanged/);
  assert.match(handler, /不能推送当前旧版本/);
});
