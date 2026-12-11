import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('manual cleanup requires a connected clean workspace and no open drafts', async () => {
  const service = await read('../src/services/cloudMediaRepository.ts');
  assert.match(service, /sync\.connection !== 'connected'/);
  assert.match(service, /sync\.userId\.toLowerCase\(\) !== ownerId/);
  assert.match(service, /sync\.localDirty/);
  assert.match(service, /sync\.remoteChanged/);
  assert.match(service, /sync\.externalChange/);
  assert.match(service, /sync\.passwordRecovery/);
  assert.match(service, /hasActiveWorkspaceDraft\(\)/);
});

test('manual cleanup uses two complete scans and compares exact Storage object metadata', async () => {
  const service = await read('../src/services/cloudMediaRepository.ts');
  const cleanup = service.slice(service.indexOf('export async function cleanupCloudMediaCandidates('));
  assert.equal((cleanup.match(/inspectCloudMediaRepository\(\)/g) || []).length, 3);
  assert.match(cleanup, /assertCompleteSyncedCleanupReport\(/);
  assert.match(service, /isSameCloudMediaCleanupCandidate\(/);
  assert.match(cleanup, /getWorkspaceRow\(\)/);
  assert.match(cleanup, /fetchRemoteWorkspace\(\)/);
  assert.match(cleanup, /workspaceFingerprint\(remote\.state\)/);
});

test('deletion is owner-scoped, Storage-API-only, and capped to one small batch', async () => {
  const service = await read('../src/services/cloudMediaRepository.ts');
  const cleanup = service.slice(service.indexOf('export async function cleanupCloudMediaCandidates('));
  assert.match(cleanup, /normalizeOwnedStoragePath\(ownerId, candidate\?\.path\)/);
  assert.match(cleanup, /MAX_CLOUD_MEDIA_CLEANUP_BATCH_SIZE/);
  assert.match(cleanup, /client\.auth\.getUser\(\)/);
  assert.match(cleanup, /client\.storage\.from\(BUCKET\)\.remove\(paths\)/);
  assert.doesNotMatch(cleanup, /\.from\(['"]storage\.objects['"]\)/);
  assert.doesNotMatch(cleanup, /\.delete\(\)/);
});

test('cleanup verifies object absence after the Storage delete request', async () => {
  const service = await read('../src/services/cloudMediaRepository.ts');
  const cleanup = service.slice(service.indexOf('export async function cleanupCloudMediaCandidates('));
  assert.match(cleanup, /const verification = await inspectCloudMediaRepository\(\)/);
  assert.match(cleanup, /verificationComplete/);
  assert.match(cleanup, /deletedObjectsVerified/);
  assert.match(cleanup, /remainingCandidateObjects/);
});


test('legacy pending-GC intents use the same manual double-scan pipeline', async () => {
  const [service, component] = await Promise.all([
    read('../src/services/cloudMediaRepository.ts'),
    read('../src/components/settings/CloudMediaInventory.vue'),
  ]);
  assert.match(service, /removeVerifiedLegacyCleanupQueuePaths/);
  assert.match(service, /if \(verificationComplete && deleted\.length\)/);
  assert.match(service, /deleted\.map\(\(candidate\) => candidate\.path\)/);
  assert.match(component, /旧版待清理队列也不会被直接执行/);
  assert.match(component, /已从旧版待清理队列移除/);
});

test('legacy queue paths are pruned only after the final Storage absence verification', async () => {
  const service = await read('../src/services/cloudMediaRepository.ts');
  const cleanup = service.slice(service.indexOf('export async function cleanupCloudMediaCandidates('));
  const finalScan = cleanup.indexOf('const verification = await inspectCloudMediaRepository()');
  const deletedSet = cleanup.indexOf('const deleted = verificationComplete');
  const queuePrune = cleanup.indexOf('removeVerifiedLegacyCleanupQueuePaths(');
  assert.ok(finalScan >= 0 && deletedSet > finalScan && queuePrune > deletedSet);
  assert.match(cleanup.slice(queuePrune), /deleted\.map\(\(candidate\) => candidate\.path\)/);
  assert.match(cleanup.slice(queuePrune), /legacyQueueWarning/);
});


test('cleanup has no elapsed-time retention or local grace ledger requirement', async () => {
  const [service, utility, component] = await Promise.all([
    read('../src/services/cloudMediaRepository.ts'),
    read('../src/domain/media/cloud-media-utils.mjs'),
    read('../src/components/settings/CloudMediaInventory.vue'),
  ]);
  assert.doesNotMatch(service, /CLEANUP_GRACE_LEDGER_PREFIX|reconcileCloudMediaCleanupGraceLedger/);
  assert.doesNotMatch(utility, /CLOUD_MEDIA_CLEANUP_GRACE_MS|reconcileCloudMediaCleanupGraceLedger/);
  assert.doesNotMatch(component, /24 小时|观察期|保护期/);
  assert.match(service, /localFingerprint && localFingerprint === remoteFingerprint/);
  assert.ok(utility.includes('entry.pendingReconciliation === false'));
  assert.ok(utility.includes('entry.reviewAsUnused !== true'));
  assert.ok(utility.includes('Date.parse'));
});

test('cleanup rejects incomplete scans, changed fingerprints and changed revisions', async () => {
  const service = await read('../src/services/cloudMediaRepository.ts');
  assert.match(service, /if \(!report\.scanComplete\)/);
  assert.match(service, /report\.localFingerprint !== localFingerprint/);
  assert.match(service, /report\.remoteFingerprint !== remoteFingerprint/);
  assert.match(service, /report\.remoteRevision !== revision/);
  assert.match(service, /!localFingerprint \|\| !remoteFingerprint \|\| localFingerprint !== remoteFingerprint/);
});

test('the UI only starts manual cleanup after explicit confirmation and never schedules it', async () => {
  const component = await read('../src/components/settings/CloudMediaInventory.vue');
  assert.match(component, /window\.confirm/);
  assert.match(component, /@click="cleanupCloudMedia"/);
  assert.match(component, /cleanupBatch/);
  assert.doesNotMatch(component, /setInterval\([^)]*cleanupCloudMedia/);
  assert.doesNotMatch(component, /onMounted\([^)]*cleanupCloudMedia/);
  assert.doesNotMatch(component, /24 小时|观察期|保护期/);
});
