import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = async (path) => readFile(new URL(path, import.meta.url), 'utf8');
const [
  coordinator,
  supabaseService,
  workspaceStore,
  appShell,
  settings,
  legacySync,
  legacyApp,
  knowledgeView,
  resourcesView,
  recordsView,
  ledgerView,
] = await Promise.all([
  read('../src/services/workspaceSyncCoordinator.ts'),
  read('../src/services/supabaseWorkspaceService.ts'),
  read('../src/stores/workspace.ts'),
  read('../src/App.vue'),
  read('../src/views/SettingsView.vue'),
  read('../public/legacy/sync-client.js'),
  read('../public/legacy/app.js'),
  read('../src/views/KnowledgeView.vue'),
  read('../src/views/ResourcesView.vue'),
  read('../src/views/RecordsView.vue'),
  read('../src/views/LedgerView.vue'),
]);

test('the coordinator is app-scoped and cleans up its watchers, auth and realtime subscriptions', () => {
  assert.match(appShell, /await store\.init\(\)[\s\S]*startWorkspaceSyncCoordinator\(store\)/);
  assert.match(appShell, /stopSyncCoordinator\?\.\(\)/);
  assert.match(coordinator, /BroadcastChannel/);
  assert.match(coordinator, /window\.addEventListener\('storage'/);
  assert.match(coordinator, /removeEventListener\('storage'/);
  assert.match(coordinator, /unsubscribeAuth/);
  assert.match(coordinator, /closeRemoteSubscription/);
});

test('Realtime is user-scoped and exposes status plus complete remote snapshots', () => {
  assert.match(supabaseService, /\.eq\('user_id', user\.id\)/);
  assert.match(supabaseService, /event: '\*', schema: 'public', table: TABLE, filter:/);
  assert.match(supabaseService, /subscribe\(\(status\) => \{ onStatus\?\.\(String\(status\)\); \}\)/);
  assert.match(supabaseService, /fetchRemoteWorkspaceRevision/);
  assert.match(supabaseService, /row\.new/);
});

test('polling and reconnect fallback remain read-only and bounded', () => {
  assert.match(coordinator, /POLL_INTERVAL_MS = 20_000/);
  assert.match(coordinator, /fetchRemoteWorkspaceRevision\(\)/);
  assert.match(coordinator, /getSyncRetryDelay/);
  assert.match(coordinator, /RETRY_MAX_MS/);
  assert.match(coordinator, /window\.addEventListener\('online'/);
  assert.match(coordinator, /visibilitychange/);
});

test('local changes schedule media-aware automatic push only after a trusted remote baseline', () => {
  const handler = coordinator.slice(
    coordinator.indexOf('function onWorkspaceFingerprintChanged('),
    coordinator.indexOf('function onExternalBroadcast('),
  );
  const policy = coordinator.slice(
    coordinator.indexOf('function canStartAutomaticPush('),
    coordinator.indexOf('function scheduleAutomaticPush('),
  );
  assert.ok(handler.includes('broadcastLocalChange'));
  assert.ok(handler.includes('scheduleAutomaticPush()'));
  assert.ok(handler.includes('autoSyncEnabled'));
  assert.ok(policy.includes('canAutomaticallyPushWorkspace'));
  assert.ok(coordinator.includes('remoteFingerprint === localNow'));
  assert.ok(coordinator.includes('acknowledgeLocalWorkspacePush'));
  assert.ok(coordinator.includes('pushWorkspaceWithRetry(prepared.state, expectedRevision)'));
  assert.ok(coordinator.includes('prepareWorkspaceMediaForCloud(snapshot'));
  assert.ok(!coordinator.includes('store.applyRemote('));
});

test('first upload remains manual and auto sync disables on remote or local conflicts', async () => {
  const policy = await read('../src/domain/workspace/auto-sync-utils.mjs');
  assert.ok(coordinator.includes('function enableAutomaticSync()'));
  assert.ok(coordinator.includes('state.value.remoteRevision < 1'));
  assert.ok(coordinator.includes('function markRemoteWorkspaceConflict('));
  assert.ok(coordinator.includes('function markExternalChange('));
  assert.ok(coordinator.includes('disableAutomaticSync()'));
  assert.match(coordinator, /state\.value\.remoteRevision < 1/);
  assert.match(policy, /input\.remoteRevision > 0/);
  assert.match(policy, /input\.autoSyncEnabled === true/);
});

test('automatic and manual workspace pushes are single-flight and use the same media CAS pipeline', () => {
  assert.ok(coordinator.includes('autoPushInFlight || manualWorkspaceSyncInProgress'));
  assert.ok(coordinator.includes('beginManualWorkspaceSync'));
  assert.ok(coordinator.includes('endManualWorkspaceSync'));
  assert.ok(settings.includes('beginManualWorkspaceSync()'));
  assert.ok(settings.includes('endManualWorkspaceSync()'));
  assert.ok(settings.includes('acknowledgePreparedWorkspaceMedia(prepared)'));
  assert.ok(coordinator.includes('acknowledgePreparedWorkspaceMedia(prepared)'));
});

test('automatic push acknowledges Realtime self-writes by exact revision and fingerprint', () => {
  assert.ok(coordinator.includes('autoPushSnapshot = { expectedRevision, fingerprint: prepared.fingerprint }'));
  assert.ok(coordinator.includes('revision === inFlight.expectedRevision + 1'));
  assert.ok(coordinator.includes('remoteFingerprint === inFlight.fingerprint'));
  assert.ok(coordinator.includes('acknowledgedFingerprint = inFlight.fingerprint'));
});

test('remote pulls migrate media with revision CAS before local fingerprint-CAS replacement', () => {
  assert.match(settings, /const baseline = await getWorkspaceRow\(\)/);
  assert.match(settings, /prepareWorkspaceMediaForCloud\(remote\.state/);
  assert.match(settings, /store\.applyRemote\(prepared\.state, baseline\.fingerprint\)/);
  assert.match(settings, /pushWorkspaceWithRetry\(prepared\.state, remote\.revision\)/);
  assert.match(settings, /migration\.status === 'conflict'/);
  assert.match(settings, /confirmedMeta\.revision !== restoreRevision/);
  assert.match(settings, /fetchRemoteWorkspaceRevision/);
  assert.match(settings, /latestMeta\.revision !== remote\.revision/);
  assert.match(workspaceStore, /replaceWorkspaceIfFingerprint\(/);
  assert.match(workspaceStore, /markExternalWorkspaceUpdate/);
  assert.match(workspaceStore, /legacyUpdateAvailable\.value = true/);
});

test('pushing is blocked when a remote change or external workspace update is unresolved', () => {
  assert.match(settings, /syncState\.value\.externalChange \|\| syncState\.value\.remoteChanged/);
  assert.match(settings, /markRemoteWorkspaceConflict/);
  assert.match(settings, /检测到尚未提交的编辑草稿/);
  assert.match(coordinator, /revision compare-and-swap 检测到并发修改/);
  assert.match(coordinator, /latestRevision !== null && latestRevision > revision/);
});

test('all Vue write forms expose an active-draft signal for safe pulls', () => {
  for (const source of [knowledgeView, resourcesView, recordsView, ledgerView]) {
    assert.match(source, /data-workspace-draft="true"/);
  }
  assert.match(coordinator, /document\.querySelector\('\[data-workspace-draft="true"\]'\)/);
});

test('legacy bridge only adopts a clean, verifiable shared snapshot', () => {
  assert.match(legacySync, /window\.addEventListener\('storage', handleExternalWorkspaceStorage\)/);
  assert.match(legacySync, /fingerprint\(previousShared\) !== fingerprint\(local\)/);
  assert.match(legacySync, /!dirty[\s\S]*!pushInFlight[\s\S]*!inFlightUpload[\s\S]*!hasDraft/);
  assert.match(legacySync, /adapter\.applyRemoteState\(incoming\)/);
  assert.match(legacySync, /externalWorkspaceUpdatePending \|\| status\.mode === 'external-change'/);
  assert.match(legacyApp, /if\(typeof externalWorkspaceUpdatePending!==['\"]undefined['\"]&&externalWorkspaceUpdatePending\)[\s\S]*return false/);
  assert.match(legacyApp, /setExternalWorkspaceUpdatePending:value=>/);
});

test('legacy edits freeze on unresolved external updates and offer export-before-reload recovery', () => {
  assert.match(legacySync, /status\.mode === 'external-change'/);
  assert.match(legacyApp, /'external-change':'发现其他标签页更新'/);
  assert.match(legacyApp, /sync-reload-workspace/);
  assert.match(legacyApp, /export-data/);
});


test('auth refresh requests are not lost while another coordinator refresh is in flight', () => {
  assert.match(coordinator, /let refreshRequested = false/);
  assert.match(coordinator, /if \(refreshPromise\) \{\s*refreshRequested = true;\s*return refreshPromise;/);
  assert.match(coordinator, /do \{\s*refreshRequested = false;\s*await runCoordinatorRefresh\(generation\);\s*\} while \(started && refreshRequested\)/);
});

test('polling and Realtime callbacks ignore results from a previous authenticated user', () => {
  assert.match(coordinator, /const expectedUserId = activeUserId/);
  assert.match(coordinator, /activeUserId !== expectedUserId/);
  assert.match(coordinator, /remote\.user_id\.toLowerCase\(\) !== userId\.toLowerCase\(\)/);
});

test('removing Supabase configuration stops the active coordinator connection', () => {
  const handler = settings.match(/async function removeConfig\(\)[\s\S]*?\n\}/)?.[0] || '';
  assert.match(handler, /clearSupabaseConfig\(\)/);
  assert.match(handler, /await refreshWorkspaceSyncCoordinator\(\)/);
});

test('a successful JSON import clears the external-change coordinator lock', () => {
  const handler = settings.match(/async function importJson\(event: Event\)[\s\S]*?\n\}/)?.[0] || '';
  assert.match(handler, /await store\.importJson\(raw\)/);
  assert.match(handler, /acknowledgeExternalWorkspaceImport\(\)/);
});


test('revision reads verify the active Supabase user before applying metadata or snapshots', () => {
  assert.match(coordinator, /const currentUser = await getSignedInUser\(\)/);
  assert.match(coordinator, /currentUser\.id\.toLowerCase\(\) !== expectedUserId\.toLowerCase\(\)/);
  assert.match(coordinator, /full\.user_id\.toLowerCase\(\) === expectedUserId\.toLowerCase\(\)/);
});
