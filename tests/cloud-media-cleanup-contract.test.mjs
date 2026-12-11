import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPrivateMediaReference,
} from '../src/domain/media/private-media-utils.mjs';

class MemoryStorage {
  values = new Map();
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

const OWNER_A = '3b241101-e2bb-4255-8caf-4136c566a962';
const OWNER_B = '5b241101-e2bb-4255-8caf-4136c566a964';
const REF_A = createPrivateMediaReference(OWNER_A, '4b241101-e2bb-4255-8caf-4136c566a963.png');
const REF_B = createPrivateMediaReference(OWNER_A, '6b241101-e2bb-4255-8caf-4136c566a965.pdf');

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
  assert.ok(utility.includes('entry.pendingReconciliation !== false'));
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


import {
  enqueueLegacyCleanupQueueReferences,
  LEGACY_PENDING_STORAGE_GC_PREFIX,
} from '../src/domain/media/cloud-media-utils.mjs';

test('Vue writes cleanup intent to the V21.2.10-compatible owner queue without executing deletes', () => {
  const storage = new MemoryStorage();
  const queued = enqueueLegacyCleanupQueueReferences(storage, [REF_A, REF_B, REF_A]);
  assert.deepEqual(queued, { added: 2, owners: 1 });
  assert.deepEqual(JSON.parse(storage.getItem(LEGACY_PENDING_STORAGE_GC_PREFIX + OWNER_A)), [
    OWNER_A + '/4b241101-e2bb-4255-8caf-4136c566a963.png',
    OWNER_A + '/6b241101-e2bb-4255-8caf-4136c566a965.pdf',
  ]);
  assert.deepEqual(enqueueLegacyCleanupQueueReferences(storage, [REF_A]), { added: 0, owners: 1 });
});

test('cloud cleanup intent is durable per owner and rejects foreign or unsafe paths', () => {
  const storage = new MemoryStorage();
  const foreign = createPrivateMediaReference(OWNER_B, '7b241101-e2bb-4255-8caf-4136c566a966.png');
  enqueueLegacyCleanupQueueReferences(storage, [REF_A, foreign]);
  assert.equal(JSON.parse(storage.getItem(LEGACY_PENDING_STORAGE_GC_PREFIX + OWNER_A)).length, 1);
  assert.equal(JSON.parse(storage.getItem(LEGACY_PENDING_STORAGE_GC_PREFIX + OWNER_B)).length, 1);
  assert.throws(() => enqueueLegacyCleanupQueueReferences(storage, [
    'supabase-storage://knowledge-media/' + OWNER_A + '/../outside.png',
  ]), /unsafe Storage path/);
  assert.throws(() => enqueueLegacyCleanupQueueReferences(storage, [
    'supabase-storage://knowledge-media/not-a-uuid/file.png',
  ]), /malformed/);
});

test('malformed legacy cleanup queue is retained and never overwritten', () => {
  const storage = new MemoryStorage();
  const key = LEGACY_PENDING_STORAGE_GC_PREFIX + OWNER_A;
  storage.setItem(key, '{broken');
  assert.throws(() => enqueueLegacyCleanupQueueReferences(storage, [REF_A]), /not valid JSON/);
  assert.equal(storage.getItem(key), '{broken');
});
