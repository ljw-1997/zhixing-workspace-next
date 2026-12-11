import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getWorkspaceResetPolicy } from '../src/domain/workspace/reset-policy.mjs';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('workspace reset warns when an established baseline will propagate the empty workspace', () => {
  const policy = getWorkspaceResetPolicy({
    autoSyncEnabled: true,
    remoteRevision: 8,
  });
  assert.deepEqual(policy, {
    canReset: true,
    blockedReason: '',
    willSyncToCloud: true,
    requiresManualRemoteReview: false,
  });
});

test('workspace reset does not create or overwrite an unconfirmed cloud baseline', () => {
  const firstMigration = getWorkspaceResetPolicy({
    autoSyncEnabled: false,
    remoteRevision: 0,
  });
  const signedOut = getWorkspaceResetPolicy({
    autoSyncEnabled: false,
    remoteRevision: null,
  });
  assert.equal(firstMigration.canReset, true);
  assert.equal(firstMigration.willSyncToCloud, false);
  assert.equal(firstMigration.requiresManualRemoteReview, true);
  assert.equal(signedOut.willSyncToCloud, false);
});

test('workspace reset fails closed for drafts, conflicts, external changes and in-flight writes', () => {
  for (const key of [
    'busy',
    'legacyUpdateAvailable',
    'recoveryRequired',
    'remoteChanged',
    'externalChange',
    'autoPushInFlight',
    'hasActiveDraft',
  ]) {
    const policy = getWorkspaceResetPolicy({ [key]: true, autoSyncEnabled: true, remoteRevision: 12 });
    assert.equal(policy.canReset, false, `reset must be blocked by ${key}`);
    assert.ok(policy.blockedReason.length > 0);
    assert.equal(policy.willSyncToCloud, true);
  }
});

test('the reset UI uses the atomic JSON import path and serializes against automatic sync', async () => {
  const [settings, store, repository, normalizer, coordinator] = await Promise.all([
    read('../src/views/SettingsView.vue'),
    read('../src/stores/workspace.ts'),
    read('../src/infrastructure/db/workspaceRepository.ts'),
    read('../src/domain/workspace/workspace-normalizer.mjs'),
    read('../src/services/workspaceSyncCoordinator.ts'),
  ]);
  assert.match(settings, /const baseline = await getWorkspaceRow\(\)/);
  assert.match(settings, /await store\.resetWorkspace\(baseline\.fingerprint\)/);
  assert.match(settings, /acknowledgeWorkspaceReset\(\)/);
  assert.match(store, /async function resetWorkspace\(expectedFingerprint: string\)/);
  assert.match(store, /replaceWorkspaceIfFingerprint\([\s\S]*?defaultWorkspace\(\)[\s\S]*?expectedFingerprint/);
  assert.match(store, /assertLegacyMirrorMatches\(expectedFingerprint\)/);
  assert.match(repository, /if \(!matchesBaseline\)/);
  assert.match(repository, /database\.recovery\.add\(backup\)/);
  assert.match(settings, /acknowledgeExternalWorkspaceImport\(\)/);
  assert.match(settings, /beginManualWorkspaceSync\(\)/);
  assert.match(settings, /finally \{[\s\S]*endManualWorkspaceSync\(\)/);
  assert.match(settings, /window\.confirm\(confirmation\)/);
  assert.match(settings, /空工作区会在同步保护检查通过后自动推送/);
  assert.match(settings, /已上传的图片和附件文件不会被本操作删除/);
  assert.match(normalizer, /profileName: '朋友'/);
  assert.match(normalizer, /ledgerCategories: DEFAULT_CATEGORIES/);
  assert.match(coordinator, /revision compare-and-swap/);
  assert.match(coordinator, /export function acknowledgeWorkspaceReset\(\)/);
  assert.match(coordinator, /state\.value\.autoSyncEnabled && state\.value\.remoteRevision !== null && state\.value\.remoteRevision > 0/);
  assert.match(coordinator, /工作区已重置并留存本机恢复快照/);
  assert.match(coordinator, /state\.value\.remoteChanged \|\| state\.value\.externalChange/);
});

test('reset policy does not permit reset while recovery or cloud conflict protections are active', () => {
  const policy = getWorkspaceResetPolicy({
    recoveryRequired: true,
    remoteChanged: true,
    externalChange: true,
  });
  assert.equal(policy.canReset, false);
  assert.match(policy.blockedReason, /恢复保护/);
});

test('reset acknowledgement preserves the verified auto-sync baseline but does not erase concurrent conflicts', async () => {
  const coordinator = await read('../src/services/workspaceSyncCoordinator.ts');
  const resetAck = coordinator.slice(
    coordinator.indexOf('export function acknowledgeWorkspaceReset()'),
    coordinator.indexOf('export async function pushWorkspaceWithRetry('),
  );
  assert.match(resetAck, /if \(state\.value\.remoteChanged \|\| state\.value\.externalChange \|\| state\.value\.passwordRecovery\)/);
  assert.match(resetAck, /if \(state\.value\.autoSyncEnabled && state\.value\.remoteRevision !== null && state\.value\.remoteRevision > 0\)/);
  assert.match(resetAck, /scheduleAutomaticPush\(WORKSPACE_AUTO_PUSH_FOLLOWUP_MS\)/);
  assert.doesNotMatch(resetAck, /disableAutomaticSync\(\)/);
  assert.doesNotMatch(resetAck, /state\.value\.remoteChanged = false/);
});
