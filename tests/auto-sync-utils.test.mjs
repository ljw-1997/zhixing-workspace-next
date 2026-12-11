import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKSPACE_AUTO_PUSH_DEBOUNCE_MS,
  WORKSPACE_AUTO_PUSH_FOLLOWUP_MS,
  WORKSPACE_AUTO_PUSH_RETRY_BASE_MS,
  WORKSPACE_AUTO_PUSH_RETRY_MAX_MS,
  canAutomaticallyPushWorkspace,
} from '../src/domain/workspace/auto-sync-utils.mjs';

const valid = {
  autoSyncEnabled: true,
  connection: 'connected',
  userId: 'user-1',
  remoteRevision: 4,
  localDirty: true,
};

test('automatic push requires an already established remote baseline', () => {
  assert.equal(canAutomaticallyPushWorkspace(valid), true);
  assert.equal(canAutomaticallyPushWorkspace({ ...valid, autoSyncEnabled: false }), false);
  assert.equal(canAutomaticallyPushWorkspace({ ...valid, remoteRevision: 0 }), false);
  assert.equal(canAutomaticallyPushWorkspace({ ...valid, remoteRevision: null }), false);
  assert.equal(canAutomaticallyPushWorkspace({ ...valid, userId: '' }), false);
  assert.equal(canAutomaticallyPushWorkspace({ ...valid, connection: 'reconnecting' }), false);
});

test('automatic push fails closed for conflicts, drafts, recovery and external updates', () => {
  for (const [key, value] of [
    ['remoteChanged', true],
    ['externalChange', true],
    ['passwordRecovery', true],
    ['hasActiveDraft', true],
    ['legacyUpdateAvailable', true],
    ['recoveryRequired', true],
    ['autoPushInFlight', true],
    ['localDirty', false],
  ]) {
    assert.equal(canAutomaticallyPushWorkspace({ ...valid, [key]: value }), false, key);
  }
});

test('automatic push timing matches the legacy debounce and bounded retry policy', () => {
  assert.equal(WORKSPACE_AUTO_PUSH_DEBOUNCE_MS, 850);
  assert.equal(WORKSPACE_AUTO_PUSH_FOLLOWUP_MS, 150);
  assert.equal(WORKSPACE_AUTO_PUSH_RETRY_BASE_MS, 4_000);
  assert.equal(WORKSPACE_AUTO_PUSH_RETRY_MAX_MS, 300_000);
});
