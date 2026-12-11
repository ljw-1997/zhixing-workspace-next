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
  const [settings, migration, normalizer, coordinator] = await Promise.all([
    read('../src/views/SettingsView.vue'),
    read('../src/services/workspaceMigration.ts'),
    read('../src/domain/workspace/workspace-normalizer.mjs'),
    read('../src/services/workspaceSyncCoordinator.ts'),
  ]);
  assert.match(settings, /const emptyWorkspace = defaultWorkspace\(\)/);
  assert.match(settings, /await store\.importJson\(payload\)/);
  assert.match(settings, /acknowledgeExternalWorkspaceImport\(\)/);
  assert.match(settings, /beginManualWorkspaceSync\(\)/);
  assert.match(settings, /finally \{[\s\S]*endManualWorkspaceSync\(\)/);
  assert.match(settings, /window\.confirm\(confirmation\)/);
  assert.match(settings, /空工作区会在同步保护检查通过后自动推送/);
  assert.match(settings, /已上传的图片和附件文件不会被本操作删除/);
  assert.match(migration, /saveWorkspace\(state, 'json-import', \{[\s\S]*overwrite: true[\s\S]*recoveryReason/);
  assert.match(normalizer, /profileName: '朋友'/);
  assert.match(normalizer, /ledgerCategories: DEFAULT_CATEGORIES/);
  assert.match(coordinator, /revision compare-and-swap/);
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
