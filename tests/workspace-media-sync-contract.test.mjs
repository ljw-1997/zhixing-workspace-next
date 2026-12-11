import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const [service, settings, store, queue, syncService, legacy] = await Promise.all([
  read('../src/services/workspaceMediaSyncService.ts'),
  read('../src/views/SettingsView.vue'),
  read('../src/stores/workspace.ts'),
  read('../src/domain/media/media-reconciliation-queue.mjs'),
  read('../src/services/supabaseWorkspaceService.ts'),
  read('../public/legacy/sync-client.js'),
]);

test('Vue media preparation reuses stable local IDs and validates ownership of existing cloud media', () => {
  assert.match(service, /getStableLocalMediaId\(source\)/);
  assert.match(service, /stableObjectId: candidate\.objectId/);
  assert.match(service, /parsed\.ownerId !== ownerId/);
  assert.match(service, /getLocalMediaStore\(\)/);
  assert.match(service, /\.getBlob\(candidate\.source\)/);
  assert.match(service, /rewriteWorkspaceBackupMediaReferences/);
  assert.match(service, /remaining[\s\S]*indexeddb-media/);
});

test('media candidates are persisted before any bounded Storage upload begins', () => {
  const queued = service.indexOf('enqueueMediaReconciliationReferences');
  const upload = service.indexOf('runBoundedConcurrent(candidates');
  assert.ok(queued >= 0 && upload > queued);
  assert.match(service, /MAX_WORKSPACE_MEDIA_CONCURRENCY|runBoundedConcurrent/);
  assert.match(queue, /private-media-reconcile\.v1:/);
  assert.match(queue, /one key per object/i);
  const preparationOnly = service.slice(0, service.indexOf('export async function acknowledgePreparedWorkspaceMedia('));
  assert.doesNotMatch(preparationOnly, /\.remove\s*\(|deleteMany\s*\(/);
  assert.match(service, /removeMediaReconciliationReferences/);
});

test('manual push clears media reconciliation markers only after remote revision CAS succeeds', () => {
  const handler = settings.match(/async function pushLocal\(\)[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(handler.indexOf('prepareWorkspaceMediaForCloud') < handler.indexOf('pushWorkspaceWithRetry'));
  assert.match(handler, /pushWorkspaceWithRetry\(prepared\.state, remoteRevision\.value\)/);
  assert.match(handler, /if \(result\.status === 'conflict'\)/);
  assert.ok(handler.indexOf('store.applyMediaReferenceRewrite') > handler.indexOf('} else {'));
  assert.match(handler, /acknowledgeLocalWorkspacePush\(result\.revision, result\.updatedAt, prepared\.fingerprint\)/);
  assert.match(handler, /acknowledgePreparedWorkspaceMedia\(prepared\)/);
});

test('cloud pull clears media markers only after migration CAS and a confirming revision read', () => {
  const handler = settings.match(/async function pullRemote\(\)[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(handler.includes('pushWorkspaceWithRetry(prepared.state, remote.revision)'));
  assert.ok(handler.indexOf('acknowledgePreparedWorkspaceMedia(prepared)')
    > handler.indexOf('confirmedMeta.revision !== restoreRevision'));
});

test('media reconciliation acknowledgement only removes exact refs from the prepared snapshot owner', () => {
  const acknowledgement = service.match(/export async function acknowledgePreparedWorkspaceMedia\([\s\S]*?\n\}/)?.[0] || '';
  assert.ok(acknowledgement);
  assert.match(acknowledgement, /prepared\.uploadedReferences/);
  assert.match(acknowledgement, /getSignedInUser\(\)/);
  assert.match(acknowledgement, /parsed\.ownerId !== ownerId/);
  assert.match(acknowledgement, /removeMediaReconciliationReferences\(storage, ownerId, references\)/);
});

test('local URI replacement uses a fingerprint CAS and creates a Recovery snapshot without clearing Undo queues', () => {
  const handler = store.match(/async function applyMediaReferenceRewrite\([\s\S]*?\n  \}/)?.[0] || '';
  assert.match(handler, /replaceWorkspaceIfFingerprint/);
  assert.match(handler, /current\.source/);
  assert.match(handler, /云端确认媒体上传后替换本地引用之前的自动恢复快照/);
  assert.match(handler, /mirrorLegacyWorkspace/);
  assert.doesNotMatch(handler, /clearKnowledgeUndoQueue|clearResourceUndoQueue|persistUndoQueue\(\[\]\)/);
});

test('legacy V21.2.10 automatic media sync remains available as the compatibility route', () => {
  assert.match(legacy, /async function prepareStateForStorage/);
  assert.match(legacy, /commitPreparedMediaAfterCloudAck/);
  assert.match(legacy, /queuePreparedMediaForReconciliation/);
  assert.match(legacy, /\.eq\('revision', expectedRevision\)/);
});

test('JSON-only low-level service continues rejecting unresolved media references', () => {
  assert.match(syncService, /collectWorkspaceMediaReferences\(state\)/);
  assert.match(syncService, /indexeddb-media/);
  assert.match(syncService, /不会上传媒体二进制/);
});


test('automatic workspace push prepares media and only acknowledges reconciliation after CAS success', async () => {
  const coordinator = await read('../src/services/workspaceSyncCoordinator.ts');
  const automatic = coordinator.slice(
    coordinator.indexOf('async function runAutomaticPush('),
    coordinator.indexOf('function onWorkspaceFingerprintChanged('),
  );
  assert.match(automatic, /prepareWorkspaceMediaForCloud\(snapshot/);
  assert.match(automatic, /pushWorkspaceWithRetry\(prepared\.state, expectedRevision\)/);
  assert.ok(automatic.indexOf('pushWorkspaceWithRetry(prepared.state, expectedRevision)')
    < automatic.indexOf('acknowledgePreparedWorkspaceMedia(prepared)'));
  assert.match(automatic, /if \(result\.status === 'conflict'\)/);
  assert.match(automatic, /store\.applyMediaReferenceRewrite\(prepared\.state, prepared\.originalFingerprint\)/);
  assert.match(automatic, /acknowledgeLocalWorkspacePush\(result\.revision, result\.updatedAt, prepared\.fingerprint\)/);
});

test('automatic push is blocked until a non-empty cloud baseline is explicitly established', async () => {
  const [coordinator, settings, policy] = await Promise.all([
    read('../src/services/workspaceSyncCoordinator.ts'),
    read('../src/views/SettingsView.vue'),
    read('../src/domain/workspace/auto-sync-utils.mjs'),
  ]);
  assert.match(policy, /input\.remoteRevision > 0/);
  assert.match(coordinator, /function enableAutomaticSync[\s\S]*state\.value\.remoteRevision < 1/);
  assert.match(coordinator, /if \(remote\)[\s\S]*handleRemoteSnapshot/);
  assert.match(coordinator, /acknowledgeLocalWorkspacePush/);
  assert.match(settings, /首次迁移到空云端仍需手动确认/);
});

test('auto push uses debounce, bounded retry and pauses for edits, conflicts and external updates', async () => {
  const [coordinator, policy] = await Promise.all([
    read('../src/services/workspaceSyncCoordinator.ts'),
    read('../src/domain/workspace/auto-sync-utils.mjs'),
  ]);
  const autoRun = coordinator.slice(
    coordinator.indexOf('async function runAutomaticPush('),
    coordinator.indexOf('function onWorkspaceFingerprintChanged('),
  );
  assert.match(coordinator, /WORKSPACE_AUTO_PUSH_DEBOUNCE_MS/);
  assert.match(coordinator, /WORKSPACE_AUTO_PUSH_RETRY_BASE_MS/);
  assert.match(coordinator, /WORKSPACE_AUTO_PUSH_RETRY_MAX_MS/);
  assert.match(policy, /WORKSPACE_AUTO_PUSH_DEBOUNCE_MS = 850/);
  assert.match(policy, /WORKSPACE_AUTO_PUSH_RETRY_BASE_MS = 4_000/);
  assert.match(policy, /WORKSPACE_AUTO_PUSH_RETRY_MAX_MS = 5 \* 60 \* 1000/);
  assert.match(coordinator, /hasActiveWorkspaceDraft\(\)/);
  assert.match(autoRun, /isRetryableSyncError\(cause\)/);
  assert.match(autoRun, /markRemoteWorkspaceConflict/);
  assert.match(autoRun, /latestRevision !== expectedRevision/);
  assert.match(autoRun, /durableRowAfterMedia\.fingerprint !== originalFingerprint/);
  assert.match(autoRun, /durableRowBeforeCas\.fingerprint !== originalFingerprint/);
  assert.ok(autoRun.indexOf('await getWorkspaceRow()') > autoRun.indexOf('prepareWorkspaceMediaForCloud(snapshot'));
  assert.match(autoRun, /disableAutomaticSync/);
});

test('manual push and pull do not race an automatic push', async () => {
  const [coordinator, settings] = await Promise.all([
    read('../src/services/workspaceSyncCoordinator.ts'),
    read('../src/views/SettingsView.vue'),
  ]);
  assert.match(coordinator, /export function beginManualWorkspaceSync\(\): boolean/);
  assert.match(coordinator, /export function endManualWorkspaceSync\(\)/);
  assert.match(settings, /if \(!beginManualWorkspaceSync\(\)\)/);
  assert.match(settings, /finally \{[\s\S]*endManualWorkspaceSync\(\)/);
});
