import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const [settings, mediaService, store, backupService, queue] = await Promise.all([
  read('../src/views/SettingsView.vue'),
  read('../src/services/workspaceMediaSyncService.ts'),
  read('../src/stores/workspace.ts'),
  read('../src/services/workspaceZipBackupService.ts'),
  read('../src/domain/media/media-reconciliation-queue.mjs'),
]);

test('cloud restore prepares remote media before any local workspace replacement', () => {
  const handler = settings.match(/async function pullRemote\(\)[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(handler.indexOf('prepareWorkspaceMediaForCloud(remote.state') >= 0);
  assert.ok(handler.indexOf('prepareWorkspaceMediaForCloud(remote.state') < handler.indexOf('store.applyRemote(prepared.state'));
  assert.match(handler, /fetchRemoteWorkspaceRevision\(\)/);
  assert.match(handler, /confirmedMeta\.revision !== restoreRevision/);
  assert.match(handler, /hasActiveWorkspaceDraft\(\)/);
  assert.match(handler, /store\.applyRemote\(prepared\.state, baseline\.fingerprint\)/);
});

test('legacy inline/local media is migrated through revision CAS before cloud restore', () => {
  const handler = settings.match(/async function pullRemote\(\)[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(handler.indexOf('pushWorkspaceWithRetry(prepared.state, remote.revision)') > handler.indexOf('if (prepared.changed)'));
  assert.ok(handler.indexOf('pushWorkspaceWithRetry(prepared.state, remote.revision)') < handler.indexOf('store.applyRemote(prepared.state'));
  assert.match(handler, /migration\.status === 'conflict'/);
  assert.match(handler, /markRemoteWorkspaceConflict/);
  assert.match(handler, /云端附件迁移期间发现 revision 冲突/);
});

test('migration conflict aborts restore and leaves uploaded media in the durable reconciliation queue', () => {
  const handler = settings.match(/async function pullRemote\(\)[\s\S]*?\n\}/)?.[0] || '';
  const conflictAt = handler.indexOf("if (migration.status === 'conflict')");
  const applyAt = handler.indexOf('store.applyRemote(prepared.state');
  assert.ok(conflictAt >= 0 && applyAt > conflictAt);
  assert.match(handler.slice(conflictAt, applyAt), /throw new Error/);
  assert.match(handler.slice(conflictAt, applyAt), /待核验队列/);
  assert.match(mediaService, /enqueueMediaReconciliationReferences/);
  assert.match(queue, /MAX_MEDIA_RECONCILIATION_QUEUE_ITEMS/);
});

test('cloud restore refuses foreign-owner Storage references and missing local media blobs', () => {
  assert.match(mediaService, /parsed\.ownerId !== ownerId/);
  assert.match(mediaService, /其他 Supabase 账号的私有附件/);
  assert.match(mediaService, /本机缺少附件元数据/);
  assert.match(mediaService, /getBlob\(candidate\.source\)/);
  assert.match(mediaService, /本机缺少附件/);
});

test('local cloud restore is still committed atomically with a pre-replacement Recovery snapshot', () => {
  const handler = store.match(/async function applyRemote\([\s\S]*?\n  \}/)?.[0] || '';
  assert.match(handler, /replaceWorkspaceIfFingerprint/);
  assert.match(handler, /baseline/);
  assert.match(handler, /mirrorLegacyWorkspace/);
  assert.match(backupService, /restoreWorkspaceZipBackup/);
  assert.match(backupService, /committed = true/);
  assert.match(backupService, /discardKnowledgeMediaReferences\(createdReferences, expectedStamps\)/);
});

test('cloud restore does not delete local or remote media as part of staging', () => {
  const handler = settings.match(/async function pullRemote\(\)[\s\S]*?\n\}/)?.[0] || '';
  assert.doesNotMatch(handler, /\.remove\s*\(|deleteMany\s*\(/);
  assert.doesNotMatch(mediaService, /\.remove\s*\(|deleteMany\s*\(/);
});
