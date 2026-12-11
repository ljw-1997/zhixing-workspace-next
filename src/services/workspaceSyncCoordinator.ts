import { readonly, ref, watch } from 'vue';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { WorkspaceV5 } from '../domain/workspace/types';
import { LEGACY_STORAGE_KEY, normalizeWorkspace, workspaceFingerprint } from '../domain/workspace/workspace-normalizer.mjs';
import { getSupabaseClient } from '../infrastructure/supabase/client';
import { getWorkspaceRow } from '../infrastructure/db/workspaceRepository';
import {
  fetchRemoteWorkspace,
  fetchRemoteWorkspaceRevision,
  getSignedInUser,
  pushWorkspaceWithRevision,
  subscribeToRemoteWorkspace,
  type PushResult,
} from './supabaseWorkspaceService';
import { getSyncRetryDelay, isNewerRemoteRevision, isRetryableSyncError, retryWithBackoff } from '../domain/workspace/sync-coordinator-utils.mjs';
import {
  canAutomaticallyPushWorkspace,
  WORKSPACE_AUTO_PUSH_DEBOUNCE_MS,
  WORKSPACE_AUTO_PUSH_FOLLOWUP_MS,
  WORKSPACE_AUTO_PUSH_RETRY_BASE_MS,
  WORKSPACE_AUTO_PUSH_RETRY_MAX_MS,
} from '../domain/workspace/auto-sync-utils.mjs';
import {
  acknowledgePreparedWorkspaceMedia,
  prepareWorkspaceMediaForCloud,
  type PreparedWorkspaceMedia,
} from './workspaceMediaSyncService';

const SYNC_CHANNEL = 'zhixing-workspace-sync-v1';
const POLL_INTERVAL_MS = 20_000;
const RETRY_BASE_MS = 4_000;
const RETRY_MAX_MS = 5 * 60 * 1000;

export interface WorkspaceSyncCoordinatorState {
  connection: 'starting' | 'local-only' | 'signed-out' | 'connecting' | 'connected' | 'reconnecting' | 'error';
  userId: string;
  remoteRevision: number | null;
  remoteUpdatedAt: string;
  remoteChanged: boolean;
  localDirty: boolean;
  externalChange: boolean;
  passwordRecovery: boolean;
  autoSyncEnabled: boolean;
  autoPushInFlight: boolean;
  autoPushRetryAttempt: number;
  autoPushRetryInMs: number;
  retryAttempt: number;
  retryInMs: number;
  lastCheckedAt: string;
  message: string;
}

interface WorkspaceStoreAdapter {
  workspace: WorkspaceV5;
  initialized: boolean;
  legacyUpdateAvailable?: boolean;
  recoveryRequired?: boolean;
  markExternalWorkspaceUpdate(reason?: string): void;
  applyMediaReferenceRewrite?(candidate: WorkspaceV5, expectedFingerprint: string): Promise<WorkspaceV5>;
}

const state = ref<WorkspaceSyncCoordinatorState>({
  connection: 'starting',
  userId: '',
  remoteRevision: null,
  remoteUpdatedAt: '',
  remoteChanged: false,
  localDirty: false,
  externalChange: false,
  passwordRecovery: false,
  autoSyncEnabled: false,
  autoPushInFlight: false,
  autoPushRetryAttempt: 0,
  autoPushRetryInMs: 0,
  retryAttempt: 0,
  retryInMs: 0,
  lastCheckedAt: '',
  message: '正在初始化本地同步协调器…',
});

export const workspaceSyncState = readonly(state);

let store: WorkspaceStoreAdapter | null = null;
let started = false;
let activeClient: SupabaseClient | null = null;
let unsubscribeAuth: (() => void) | null = null;
let unsubscribeRemote: (() => Promise<void>) | null = null;
let pollTimer: number | null = null;
let retryTimer: number | null = null;
let autoPushTimer: number | null = null;
let autoPushInFlight = false;
let autoPushRequested = false;
let autoPushAttempt = 0;
let autoPushSnapshot: { expectedRevision: number; fingerprint: string } | null = null;
let manualWorkspaceSyncInProgress = false;
let retryAttempt = 0;
let generation = 0;
let refreshPromise: Promise<void> | null = null;
let refreshRequested = false;
let stopWorkspaceWatch: (() => void) | null = null;
let broadcast: BroadcastChannel | null = null;
let sourceId = '';
let localFingerprint = '';
let acknowledgedFingerprint = '';
let latestRevision: number | null = null;
let activeUserId = '';
let storageListener: ((event: StorageEvent) => void) | null = null;
let onlineListener: (() => void) | null = null;
let visibilityListener: (() => void) | null = null;

function currentFingerprint(): string {
  if (!store || !store.initialized) return '';
  return workspaceFingerprint(store.workspace);
}

function clearAutoPushTimer() {
  if (autoPushTimer !== null) window.clearTimeout(autoPushTimer);
  autoPushTimer = null;
  state.value.autoPushRetryInMs = 0;
}

function disableAutomaticSync() {
  state.value.autoSyncEnabled = false;
  autoPushRequested = false;
  clearAutoPushTimer();
}

function enableAutomaticSync() {
  if (state.value.remoteRevision === null || state.value.remoteRevision < 1
    || state.value.remoteChanged || state.value.externalChange || state.value.passwordRecovery) {
    return;
  }
  state.value.autoSyncEnabled = true;
}

function clearRuntimeTimers() {
  if (pollTimer !== null) window.clearInterval(pollTimer);
  if (retryTimer !== null) window.clearTimeout(retryTimer);
  pollTimer = null;
  retryTimer = null;
  clearAutoPushTimer();
}

async function closeRemoteSubscription() {
  const stop = unsubscribeRemote;
  unsubscribeRemote = null;
  if (stop) {
    try { await stop(); } catch { /* Reconnect will create a fresh channel. */ }
  }
}

function setMessage(message: string) {
  state.value.message = message;
}

function markExternalChange(message: string) {
  disableAutomaticSync();
  state.value.externalChange = true;
  state.value.remoteChanged = false;
  state.value.remoteRevision = null;
  state.value.localDirty = true;
  setMessage(message);
  store?.markExternalWorkspaceUpdate(message);
}

function broadcastLocalChange(fingerprint: string) {
  try {
    broadcast?.postMessage({
      type: 'workspace-changed',
      sourceId,
      fingerprint,
      updatedAt: new Date().toISOString(),
    });
  } catch { /* localStorage remains the compatibility signal */ }
}

function canStartAutomaticPush(): boolean {
  return canAutomaticallyPushWorkspace({
    autoSyncEnabled: state.value.autoSyncEnabled,
    connection: state.value.connection,
    userId: activeUserId,
    remoteRevision: latestRevision,
    localDirty: state.value.localDirty,
    remoteChanged: state.value.remoteChanged,
    externalChange: state.value.externalChange,
    passwordRecovery: state.value.passwordRecovery,
    hasActiveDraft: hasActiveWorkspaceDraft(),
    legacyUpdateAvailable: store?.legacyUpdateAvailable ?? true,
    recoveryRequired: store?.recoveryRequired ?? true,
    autoPushInFlight: autoPushInFlight || manualWorkspaceSyncInProgress,
  });
}

function scheduleAutomaticPush(delayMs: number = WORKSPACE_AUTO_PUSH_DEBOUNCE_MS, expectedGeneration = generation) {
  if (!started || expectedGeneration !== generation || !state.value.autoSyncEnabled) return;
  if (autoPushInFlight) {
    autoPushRequested = true;
    return;
  }
  if (!canStartAutomaticPush()) {
    // An open edit form is a temporary pause, not a reason to lose the dirty
    // snapshot. Recheck after the debounce until the user closes/saves it.
    if (hasActiveWorkspaceDraft() && state.value.autoSyncEnabled
      && !state.value.remoteChanged && !state.value.externalChange && !state.value.passwordRecovery) {
      clearAutoPushTimer();
      autoPushTimer = window.setTimeout(() => {
        autoPushTimer = null;
        scheduleAutomaticPush(WORKSPACE_AUTO_PUSH_DEBOUNCE_MS, expectedGeneration);
      }, WORKSPACE_AUTO_PUSH_DEBOUNCE_MS);
    }
    return;
  }
  clearAutoPushTimer();
  const delay = Math.max(0, Math.floor(Number(delayMs) || 0));
  state.value.autoPushRetryInMs = delay;
  autoPushTimer = window.setTimeout(() => {
    autoPushTimer = null;
    state.value.autoPushRetryInMs = 0;
    void runAutomaticPush(expectedGeneration);
  }, delay);
}

async function runAutomaticPush(expectedGeneration: number): Promise<void> {
  if (!started || expectedGeneration !== generation || autoPushInFlight) return;
  if (!canStartAutomaticPush() || !store) return;

  const expectedUserId = activeUserId;
  const expectedRevision = latestRevision;
  if (!expectedUserId || expectedRevision === null || expectedRevision < 1) return;

  const snapshot = structuredClone(store.workspace) as WorkspaceV5;
  const originalFingerprint = workspaceFingerprint(snapshot);
  if (!originalFingerprint || originalFingerprint === acknowledgedFingerprint) {
    state.value.localDirty = false;
    return;
  }
  if (hasActiveWorkspaceDraft()) {
    scheduleAutomaticPush(WORKSPACE_AUTO_PUSH_DEBOUNCE_MS, expectedGeneration);
    return;
  }

  autoPushInFlight = true;
  autoPushRequested = false;
  state.value.autoPushInFlight = true;
  setMessage('本机工作区已保存，正在准备附件并自动推送到云端…');
  let prepared: PreparedWorkspaceMedia | null = null;
  try {
    prepared = await prepareWorkspaceMediaForCloud(snapshot, (progress) => {
      if (expectedGeneration === generation && activeUserId === expectedUserId) {
        setMessage(progress.message);
      }
    });

    if (expectedGeneration !== generation || activeUserId !== expectedUserId) return;
    // BroadcastChannel/storage notifications are fast but asynchronous. Re-read
    // the durable IndexedDB row before the remote CAS so a tab that missed a
    // notification cannot push an older in-memory snapshot over a newer local save.
    const durableRowAfterMedia = await getWorkspaceRow();
    if (!durableRowAfterMedia || durableRowAfterMedia.fingerprint !== originalFingerprint) {
      markExternalChange('附件准备期间，另一个标签页已更新本地持久化工作区。本次自动上传已暂停，请刷新并核对最新快照。');
      return;
    }
    if (!state.value.autoSyncEnabled || state.value.remoteChanged || state.value.externalChange
      || state.value.passwordRecovery || latestRevision !== expectedRevision) {
      setMessage('准备附件期间云端版本或登录状态发生变化。本次自动推送已取消，附件待核验记录仍保留。');
      return;
    }
    if (hasActiveWorkspaceDraft()) {
      autoPushRequested = true;
      setMessage('检测到未保存的编辑草稿。本次推送已暂停；草稿关闭后会继续同步。');
      return;
    }
    if (workspaceFingerprint(store.workspace) !== originalFingerprint) {
      autoPushRequested = true;
      setMessage('附件准备期间本地又有新修改。本次旧快照未提交，正在转为准备最新版本。');
      return;
    }

    // Auth sessions can change while an upload is in flight. Re-read the
    // authenticated user immediately before the workspace CAS so local data
    // can never be committed into a newly selected account.
    const currentUser = await getSignedInUser();
    if (expectedGeneration !== generation || activeUserId !== expectedUserId) return;
    if (!currentUser || currentUser.id.toLowerCase() !== expectedUserId.toLowerCase()) {
      disableAutomaticSync();
      setMessage('附件准备期间登录账号发生变化。本次工作区写入已取消，原始本地数据和待核验附件均已保留。');
      return;
    }
    // Auth refresh can yield to other tabs. Check the durable local fingerprint
    // one final time immediately before starting the remote compare-and-swap.
    const durableRowBeforeCas = await getWorkspaceRow();
    if (!durableRowBeforeCas || durableRowBeforeCas.fingerprint !== originalFingerprint) {
      markExternalChange('提交云端前发现另一个标签页已保存了更新的本地工作区。本次自动上传已取消，请刷新并核对最新快照。');
      return;
    }
    if (latestRevision !== expectedRevision || state.value.remoteChanged
      || state.value.externalChange || state.value.passwordRecovery) {
      setMessage('云端 revision 或同步状态在提交前发生变化。本次自动推送已取消，请重新读取云端版本。');
      return;
    }

    autoPushSnapshot = { expectedRevision, fingerprint: prepared.fingerprint };
    const result = await pushWorkspaceWithRetry(prepared.state, expectedRevision);
    if (expectedGeneration !== generation || activeUserId !== expectedUserId) return;

    if (result.status === 'conflict') {
      markRemoteWorkspaceConflict(result.current?.revision ?? null, result.current?.updated_at || '');
      return;
    }

    // The row is committed by revision CAS. Reconciliation markers are removed
    // only for this exact prepared snapshot, never on upload/transport success alone.
    let reconciliationWarning = '';
    try { await acknowledgePreparedWorkspaceMedia(prepared); }
    catch (cause) {
      reconciliationWarning = ' 云端已确认，但附件待核验队列未完全清理；后续盘点会继续保护这些对象。'
        + ((cause as Error).message || '');
    }

    let mediaRewriteWarning = '';
    if (prepared.changed) {
      try {
        if (typeof store.applyMediaReferenceRewrite !== 'function') {
          throw new Error('当前工作区适配器不支持安全的媒体引用替换；云端已提交，本地原始附件保持不变。');
        }
        await store.applyMediaReferenceRewrite(prepared.state, prepared.originalFingerprint);
      } catch (cause) {
        // A newer local edit may have landed while CAS was in flight. Keep its
        // IndexedDB blobs and do not replace its workspace with an older snapshot.
        mediaRewriteWarning = ' 本地媒体引用尚未切换；较新的本地修改和原始附件已保留。'
          + ((cause as Error).message || '');
      }
    }

    acknowledgeLocalWorkspacePush(result.revision, result.updatedAt, prepared.fingerprint);
    autoPushAttempt = 0;
    state.value.autoPushRetryAttempt = 0;
    state.value.remoteRevision = latestRevision ?? result.revision;
    setMessage(state.value.localDirty
      ? '云端已确认 revision ' + result.revision + '；推送期间本地又有新修改，将继续推送最新快照。'
        + reconciliationWarning + mediaRewriteWarning
      : '工作区与媒体已自动同步到云端（revision ' + result.revision + '）。'
        + reconciliationWarning + mediaRewriteWarning);
  } catch (cause) {
    if (expectedGeneration !== generation || activeUserId !== expectedUserId) return;
    const retryable = isRetryableSyncError(cause);
    if (retryable && state.value.autoSyncEnabled && !state.value.remoteChanged
      && !state.value.externalChange && !state.value.passwordRecovery) {
      const delay = getSyncRetryDelay(
        autoPushAttempt,
        Math.random(),
        WORKSPACE_AUTO_PUSH_RETRY_BASE_MS,
        WORKSPACE_AUTO_PUSH_RETRY_MAX_MS,
      );
      autoPushAttempt += 1;
      state.value.autoPushRetryAttempt = autoPushAttempt;
      setMessage('本机数据已保留，云端暂时不可用；' + Math.ceil(delay / 1000)
        + ' 秒后自动重试。' + ((cause as Error).message || ''));
      scheduleAutomaticPush(delay, expectedGeneration);
    } else {
      disableAutomaticSync();
      setMessage('自动同步已暂停，未覆盖云端或丢弃本地数据。请检查问题后重新读取云端版本；'
        + ((cause as Error).message || ''));
    }
  } finally {
    if (autoPushSnapshot && autoPushSnapshot.expectedRevision === expectedRevision
      && autoPushSnapshot.fingerprint === prepared?.fingerprint) {
      autoPushSnapshot = null;
    }
    autoPushInFlight = false;
    state.value.autoPushInFlight = false;
    if (started && expectedGeneration === generation && activeUserId
      && state.value.autoSyncEnabled && !state.value.remoteChanged
      && !state.value.externalChange && !state.value.passwordRecovery
      && state.value.localDirty) {
      scheduleAutomaticPush(autoPushRequested
        ? WORKSPACE_AUTO_PUSH_FOLLOWUP_MS
        : WORKSPACE_AUTO_PUSH_DEBOUNCE_MS, expectedGeneration);
    }
  }
}


function onWorkspaceFingerprintChanged(nextFingerprint: string, previousFingerprint: string) {
  if (!store || !store.initialized || !previousFingerprint || nextFingerprint === previousFingerprint) return;
  localFingerprint = nextFingerprint;
  if (acknowledgedFingerprint && acknowledgedFingerprint === nextFingerprint) {
    state.value.localDirty = false;
    setMessage(state.value.autoSyncEnabled
      ? '本地工作区与最近确认的云端快照一致。'
      : '本地工作区与已确认的云端版本一致。');
  } else {
    state.value.localDirty = true;
    setMessage(state.value.autoSyncEnabled
      ? '本机已保存，正在等待自动上传…'
      : '本机已保存；首次迁移或版本冲突仍需在设置页明确确认。');
    if (state.value.autoSyncEnabled) scheduleAutomaticPush();
  }
  broadcastLocalChange(nextFingerprint);
}

function onExternalBroadcast(message: MessageEvent) {
  const payload = message.data as { type?: string; sourceId?: string; fingerprint?: string } | null;
  if (!payload || payload.type !== 'workspace-changed' || payload.sourceId === sourceId) return;
  if (payload.fingerprint && payload.fingerprint === currentFingerprint()) return;
  markExternalChange('检测到另一个知行台标签页已修改工作区。为防止覆盖，本页已暂停编辑；请先检查并导入另一标签页的最新快照。');
}

function onExternalStorage(event: StorageEvent) {
  if (event.key !== LEGACY_STORAGE_KEY) return;
  if (event.newValue === null) {
    markExternalChange('共享本地工作区镜像在另一个标签页被移除。当前数据未被自动覆盖，请先检查本地恢复区。');
    return;
  }
  try {
    const incoming = normalizeWorkspace(JSON.parse(event.newValue), { strict: true });
    if (workspaceFingerprint(incoming) === currentFingerprint()) return;
    markExternalChange('检测到完整旧版工作台或另一个标签页刚刚保存了新数据。系统不会自动覆盖；请先检查并导入最新快照。');
  } catch {
    markExternalChange('另一个标签页写入的共享工作区无法通过严格校验。当前页面已暂停编辑，请先检查旧版数据或恢复备份。');
  }
}

function clearReconnectTimer() {
  if (retryTimer !== null) window.clearTimeout(retryTimer);
  retryTimer = null;
  state.value.retryInMs = 0;
}

function scheduleReconnect(expectedGeneration: number) {
  if (!started || expectedGeneration !== generation || !activeUserId || retryTimer !== null) return;
  const delay = getSyncRetryDelay(retryAttempt, Math.random(), RETRY_BASE_MS, RETRY_MAX_MS);
  retryAttempt += 1;
  state.value.retryAttempt = retryAttempt;
  state.value.retryInMs = delay;
  state.value.connection = 'reconnecting';
  setMessage('Realtime 连接暂不可用；只读 revision 轮询仍在运行，将在 ' + Math.ceil(delay / 1000) + ' 秒后重试连接。');
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    state.value.retryInMs = 0;
    void establishRealtime(expectedGeneration);
  }, delay);
}

function handleRemoteSnapshot(revision: number, remoteState?: WorkspaceV5 | null, updatedAt?: string | null) {
  if (!Number.isFinite(revision) || revision < 0) return;
  if (revision === 0 && latestRevision !== null && latestRevision > 0) {
    disableAutomaticSync();
    latestRevision = 0;
    state.value.remoteRevision = 0;
    state.value.remoteUpdatedAt = '';
    state.value.remoteChanged = true;
    state.value.lastCheckedAt = new Date().toISOString();
    setMessage('云端工作区已删除或当前账号已无法读取。系统没有修改本地数据，请先检查云端与恢复快照。');
    return;
  }
  if (latestRevision !== null && revision <= latestRevision) return;
  latestRevision = revision;
  state.value.remoteRevision = revision;
  state.value.remoteUpdatedAt = updatedAt || '';
  state.value.lastCheckedAt = new Date().toISOString();

  const remoteFingerprint = remoteState && typeof remoteState === 'object'
    ? workspaceFingerprint(remoteState)
    : '';
  const localNow = currentFingerprint();
  const inFlight = autoPushSnapshot;
  if (inFlight && revision === inFlight.expectedRevision + 1
    && remoteFingerprint && remoteFingerprint === inFlight.fingerprint) {
    acknowledgedFingerprint = inFlight.fingerprint;
    state.value.localDirty = Boolean(localNow && localNow !== inFlight.fingerprint);
    state.value.remoteChanged = false;
    setMessage(state.value.localDirty
      ? '云端已确认上一笔自动推送；本机有更新的修改，正在准备下一笔。'
      : '本机自动推送已通过 Realtime 确认。');
    return;
  }
  if (remoteFingerprint && localNow && remoteFingerprint === localNow) {
    acknowledgedFingerprint = localNow;
    state.value.localDirty = false;
    state.value.remoteChanged = false;
    enableAutomaticSync();
    setMessage('云端已确认与本地相同的工作区快照（revision ' + revision + '）。');
    return;
  }

  disableAutomaticSync();
  state.value.remoteChanged = true;
  state.value.localDirty = state.value.localDirty || Boolean(localNow && acknowledgedFingerprint && localNow !== acknowledgedFingerprint);
  setMessage(state.value.localDirty
    ? '本地与云端都出现了新变化。自动覆盖已禁止，请读取云端版本并人工比较。'
    : '检测到云端新版本（revision ' + revision + '）。请在设置页读取并比较，不会自动覆盖本地数据。');
}

async function pollRemoteRevision(expectedGeneration: number) {
  const expectedUserId = activeUserId;
  if (!started || expectedGeneration !== generation || !expectedUserId || document.hidden) return;
  try {
    const meta = await fetchRemoteWorkspaceRevision();
    if (expectedGeneration !== generation || activeUserId !== expectedUserId) return;
    const currentUser = await getSignedInUser();
    if (expectedGeneration !== generation || activeUserId !== expectedUserId) return;
    if (!currentUser || currentUser.id.toLowerCase() !== expectedUserId.toLowerCase()) {
      refreshRequested = true;
      return;
    }
    state.value.lastCheckedAt = new Date().toISOString();
    if (!meta) {
      if (latestRevision !== null && latestRevision > 0) {
        latestRevision = 0;
        state.value.remoteRevision = 0;
        state.value.remoteChanged = true;
        setMessage('云端工作区当前不可见或已不存在。没有自动修改本地数据，请在设置页核查。');
      }
      return;
    }
    if (isNewerRemoteRevision(meta.revision, latestRevision)) {
      const full = await fetchRemoteWorkspace();
      if (expectedGeneration === generation && activeUserId === expectedUserId && full
        && full.user_id.toLowerCase() === expectedUserId.toLowerCase()) {
        handleRemoteSnapshot(full.revision, full.state, full.updated_at);
      }
    }
  } catch (error) {
    if (expectedGeneration !== generation || activeUserId !== expectedUserId) return;
    setMessage('云端状态检查暂时失败；本地数据不受影响。' + String((error as Error)?.message || ''));
  }
}

async function establishRealtime(expectedGeneration: number) {
  const expectedUserId = activeUserId;
  if (!started || expectedGeneration !== generation || !expectedUserId) return;
  await closeRemoteSubscription();
  if (expectedGeneration !== generation || activeUserId !== expectedUserId) return;
  try {
    const stop = await subscribeToRemoteWorkspace(
      (revision, remoteState, updatedAt) => {
        if (expectedGeneration !== generation || activeUserId !== expectedUserId) return;
        handleRemoteSnapshot(revision, remoteState, updatedAt);
      },
      (status) => {
        if (expectedGeneration !== generation || activeUserId !== expectedUserId) return;
        if (status === 'SUBSCRIBED') {
          retryAttempt = 0;
          state.value.retryAttempt = 0;
          clearReconnectTimer();
          state.value.connection = 'connected';
          setMessage(state.value.autoSyncEnabled
            ? '云端监听已恢复；本机未推送的修改将通过 revision CAS 自动重试。'
            : '云端变更监听已连接；首次迁移和版本冲突仍受人工确认保护。');
          if (state.value.autoSyncEnabled && state.value.localDirty) scheduleAutomaticPush(0, expectedGeneration);
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          scheduleReconnect(expectedGeneration);
        }
      },
    );
    if (expectedGeneration !== generation || activeUserId !== expectedUserId) {
      await stop();
      return;
    }
    unsubscribeRemote = stop;
  } catch (error) {
    if (expectedGeneration !== generation) return;
    setMessage('Realtime 订阅建立失败：' + String((error as Error)?.message || error));
    scheduleReconnect(expectedGeneration);
  }
}

function startPolling(expectedGeneration: number) {
  if (pollTimer !== null) window.clearInterval(pollTimer);
  pollTimer = window.setInterval(() => {
    void pollRemoteRevision(expectedGeneration);
  }, POLL_INTERVAL_MS);
}

async function connectUser(userId: string, expectedGeneration: number) {
  if (!started || expectedGeneration !== generation) return;
  if (activeUserId !== userId) {
    await closeRemoteSubscription();
    clearRuntimeTimers();
    activeUserId = userId;
    disableAutomaticSync();
    autoPushAttempt = 0;
    state.value.autoPushRetryAttempt = 0;
    latestRevision = null;
    acknowledgedFingerprint = '';
    retryAttempt = 0;
    state.value.userId = userId;
    state.value.remoteRevision = null;
    state.value.remoteUpdatedAt = '';
    state.value.remoteChanged = false;
    state.value.localDirty = false;
    state.value.externalChange = false;
  } else if (unsubscribeRemote && pollTimer !== null && retryTimer === null) {
    return;
  }

  state.value.connection = 'connecting';
  setMessage('正在读取当前账号的云端版本并建立变更监听…');
  const remote = await fetchRemoteWorkspace();
  if (expectedGeneration !== generation || activeUserId !== userId) return;
  if (remote && remote.user_id.toLowerCase() !== userId.toLowerCase()) {
    refreshRequested = true;
    setMessage('读取云端期间检测到登录账号已切换，正在重新绑定当前账号的同步会话。');
    return;
  }
  if (remote) {
    latestRevision = null;
    handleRemoteSnapshot(remote.revision, remote.state, remote.updated_at);
  } else {
    const meta = await fetchRemoteWorkspaceRevision();
    if (expectedGeneration !== generation || activeUserId !== userId) return;
    const currentUser = await getSignedInUser();
    if (expectedGeneration !== generation || activeUserId !== userId) return;
    if (!currentUser || currentUser.id.toLowerCase() !== userId.toLowerCase()) {
      refreshRequested = true;
      return;
    }
    latestRevision = meta?.revision ?? 0;
    disableAutomaticSync();
    state.value.remoteRevision = latestRevision;
    state.value.remoteUpdatedAt = meta?.updated_at || '';
    state.value.remoteChanged = false;
    state.value.lastCheckedAt = new Date().toISOString();
  }
  await establishRealtime(expectedGeneration);
  if (expectedGeneration !== generation) return;
  startPolling(expectedGeneration);
  if (retryTimer === null && state.value.connection === 'connecting') {
    state.value.connection = 'connected';
    setMessage(state.value.autoSyncEnabled
      ? '云端版本已读取；后续本机修改会自动上传并通过 revision CAS 校验。'
      : '云端版本已读取；首次迁移与版本冲突仍需用户明确确认。');
    if (state.value.autoSyncEnabled && state.value.localDirty) {
      scheduleAutomaticPush(0, expectedGeneration);
    }
  }
}

async function runCoordinatorRefresh(expectedGeneration: number): Promise<void> {
  if (!started || expectedGeneration !== generation) return;
    let client: SupabaseClient | null;
    try { client = await getSupabaseClient(); }
    catch (error) {
      state.value.connection = 'error';
      setMessage('加载 Supabase 客户端失败：' + String((error as Error)?.message || error));
      return;
    }
    if (expectedGeneration !== generation) return;
    if (client !== activeClient) {
      disableAutomaticSync();
      if (unsubscribeAuth) unsubscribeAuth();
      unsubscribeAuth = null;
      await closeRemoteSubscription();
      clearRuntimeTimers();
      activeClient = client;
      activeUserId = '';
      latestRevision = null;
      if (client) {
        const auth = client.auth.onAuthStateChange((event) => {
          if (event === 'PASSWORD_RECOVERY') state.value.passwordRecovery = true;
          else if (event === 'USER_UPDATED' || event === 'SIGNED_OUT') state.value.passwordRecovery = false;
          window.setTimeout(() => { void refreshCoordinator(); }, 0);
        });
        unsubscribeAuth = () => auth.data.subscription.unsubscribe();
      }
    }
    if (!client) {
      disableAutomaticSync();
      state.value.connection = 'local-only';
      state.value.userId = '';
      state.value.remoteRevision = null;
      setMessage('当前仅使用本地工作区；配置 Supabase 后可启用云端版本监听。');
      return;
    }
    let user;
    try { user = await getSignedInUser(); }
    catch (error) {
      state.value.connection = 'error';
      setMessage('读取 Supabase 登录状态失败：' + String((error as Error)?.message || error));
      return;
    }
    if (expectedGeneration !== generation) return;
    if (!user) {
      disableAutomaticSync();
      await closeRemoteSubscription();
      clearRuntimeTimers();
      activeUserId = '';
      state.value.connection = 'signed-out';
      state.value.userId = '';
      state.value.remoteRevision = null;
      state.value.remoteChanged = false;
      state.value.externalChange = false;
      setMessage('Supabase 已配置但尚未登录；本地数据继续正常保存。');
      return;
    }
    try {
      await connectUser(user.id, expectedGeneration);
    } catch (error) {
      if (expectedGeneration !== generation) return;
      state.value.connection = 'reconnecting';
      setMessage('云端初始化暂时失败；将在网络恢复后重试。' + String((error as Error)?.message || ''));
      scheduleReconnect(expectedGeneration);
      startPolling(expectedGeneration);
    }

}

function refreshCoordinator(): Promise<void> {
  if (!started) return Promise.resolve();
  if (refreshPromise) {
    refreshRequested = true;
    return refreshPromise;
  }
  refreshPromise = (async () => {
    do {
      refreshRequested = false;
      await runCoordinatorRefresh(generation);
    } while (started && refreshRequested);
  })().finally(() => {
    refreshPromise = null;
    if (started && refreshRequested) {
      refreshRequested = false;
      void refreshCoordinator();
    }
  });
  return refreshPromise;
}

export function startWorkspaceSyncCoordinator(workspaceStore: WorkspaceStoreAdapter): () => void {
  if (started) return stopWorkspaceSyncCoordinator;
  started = true;
  refreshRequested = false;
  store = workspaceStore;
  sourceId = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    ? crypto.randomUUID()
    : 'tab-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  localFingerprint = currentFingerprint();
  acknowledgedFingerprint = '';

  stopWorkspaceWatch = watch(
    () => currentFingerprint(),
    (nextFingerprint, previousFingerprint) => onWorkspaceFingerprintChanged(nextFingerprint, previousFingerprint),
    { flush: 'post' },
  );

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      broadcast = new BroadcastChannel(SYNC_CHANNEL);
      broadcast.addEventListener('message', onExternalBroadcast);
    } catch { broadcast = null; }
  }

  storageListener = onExternalStorage;
  window.addEventListener('storage', storageListener);
  onlineListener = () => {
    retryAttempt = 0;
    state.value.retryAttempt = 0;
    void refreshCoordinator();
    void pollRemoteRevision(generation);
    if (activeUserId && retryTimer === null) scheduleReconnect(generation);
  };
  window.addEventListener('online', onlineListener);
  visibilityListener = () => {
    if (!document.hidden) {
      void pollRemoteRevision(generation);
      if (activeUserId && !unsubscribeRemote && retryTimer === null) scheduleReconnect(generation);
    }
  };
  document.addEventListener('visibilitychange', visibilityListener);

  state.value.connection = 'starting';
  setMessage('同步协调器已启动；正在检查认证与云端连接…');
  void refreshCoordinator();
  return stopWorkspaceSyncCoordinator;
}

export function stopWorkspaceSyncCoordinator() {
  if (!started) return;
  started = false;
  generation += 1;
  stopWorkspaceWatch?.();
  stopWorkspaceWatch = null;
  if (broadcast) {
    broadcast.removeEventListener('message', onExternalBroadcast);
    broadcast.close();
    broadcast = null;
  }
  if (storageListener) window.removeEventListener('storage', storageListener);
  if (onlineListener) window.removeEventListener('online', onlineListener);
  if (visibilityListener) document.removeEventListener('visibilitychange', visibilityListener);
  storageListener = null;
  onlineListener = null;
  visibilityListener = null;
  if (unsubscribeAuth) unsubscribeAuth();
  unsubscribeAuth = null;
  void closeRemoteSubscription();
  clearRuntimeTimers();
  activeClient = null;
  activeUserId = '';
  latestRevision = null;
  refreshPromise = null;
  refreshRequested = false;
  store = null;
  localFingerprint = '';
  acknowledgedFingerprint = '';
  state.value = {
    connection: 'starting',
    userId: '',
    remoteRevision: null,
    remoteUpdatedAt: '',
    remoteChanged: false,
    localDirty: false,
    externalChange: false,
    passwordRecovery: false,
    autoSyncEnabled: false,
    autoPushInFlight: false,
    autoPushRetryAttempt: 0,
    autoPushRetryInMs: 0,
    retryAttempt: 0,
    retryInMs: 0,
    lastCheckedAt: '',
    message: '同步协调器已停止。',
  };
}

export function beginManualWorkspaceSync(): boolean {
  if (autoPushInFlight || manualWorkspaceSyncInProgress) return false;
  manualWorkspaceSyncInProgress = true;
  clearAutoPushTimer();
  return true;
}

export function endManualWorkspaceSync() {
  manualWorkspaceSyncInProgress = false;
  if (started && state.value.autoSyncEnabled && state.value.localDirty
    && !state.value.remoteChanged && !state.value.externalChange && !state.value.passwordRecovery) {
    scheduleAutomaticPush(WORKSPACE_AUTO_PUSH_FOLLOWUP_MS);
  }
}

export function refreshWorkspaceSyncCoordinator() {
  return refreshCoordinator();
}

export function markRemoteRevisionReviewed(revision: number, updatedAt: string | null = '') {
  const newerAlreadyObserved = latestRevision !== null && latestRevision > revision;
  if (!newerAlreadyObserved) {
    latestRevision = revision;
    state.value.remoteRevision = revision;
    state.value.remoteUpdatedAt = updatedAt || '';
    state.value.remoteChanged = false;
  } else {
    state.value.remoteRevision = latestRevision;
    state.value.remoteChanged = true;
  }
  state.value.lastCheckedAt = new Date().toISOString();
  if (!newerAlreadyObserved && revision > 0) {
    // Settings calls this only after a full remote read proved that the local
    // and remote workspace fingerprints match.
    acknowledgedFingerprint = currentFingerprint();
    localFingerprint = acknowledgedFingerprint;
    enableAutomaticSync();
  } else if (newerAlreadyObserved || revision <= 0) {
    disableAutomaticSync();
  }
  setMessage(newerAlreadyObserved
    ? '读取期间又观察到更高的云端 revision。当前读取结果已过期，请重新读取。'
    : (state.value.autoSyncEnabled
      ? '云端与本机版本一致。后续本机保存会自动上传，并使用 revision compare-and-swap 防止覆盖。'
      : '已读取云端 revision ' + revision + '；首次迁移与不同版本仍需人工确认。'));
}

export function markRemoteWorkspaceConflict(revision: number | null, updatedAt: string | null = '') {
  disableAutomaticSync();
  if (revision === null) {
    latestRevision = 0;
  } else if (Number.isSafeInteger(revision) && revision >= 0
    && (latestRevision === null || revision >= latestRevision)) {
    latestRevision = revision;
  }
  state.value.remoteRevision = latestRevision;
  state.value.remoteUpdatedAt = updatedAt || state.value.remoteUpdatedAt;
  state.value.remoteChanged = true;
  state.value.localDirty = true;
  state.value.lastCheckedAt = new Date().toISOString();
  setMessage('revision compare-and-swap 检测到并发修改。云端数据未被覆盖，请重新读取并人工比较。');
}

export function acknowledgeRemoteWorkspace(revision: number, updatedAt: string | null, fingerprint: string) {
  const newerAlreadyObserved = latestRevision !== null && latestRevision > revision;
  if (!newerAlreadyObserved) latestRevision = revision;
  acknowledgedFingerprint = fingerprint;
  localFingerprint = currentFingerprint();
  state.value.remoteRevision = latestRevision;
  state.value.remoteUpdatedAt = newerAlreadyObserved ? state.value.remoteUpdatedAt : (updatedAt || '');
  state.value.remoteChanged = newerAlreadyObserved;
  state.value.externalChange = false;
  state.value.localDirty = Boolean(localFingerprint && localFingerprint !== fingerprint) || newerAlreadyObserved;
  state.value.lastCheckedAt = new Date().toISOString();
  if (!newerAlreadyObserved) enableAutomaticSync();
  else disableAutomaticSync();
  setMessage(newerAlreadyObserved
    ? '本机已应用 revision ' + revision + '，但随后又观察到更高的云端版本。请重新读取最新版本。'
    : (state.value.localDirty
      ? '云端快照已应用；随后本机又有新修改，将在安全检查后自动推送。'
      : '云端快照已安全应用；替换前的本地版本已保存到恢复区。'));
}

export function acknowledgeLocalWorkspacePush(revision: number, updatedAt: string, pushedFingerprint: string) {
  const newerAlreadyObserved = latestRevision !== null && latestRevision > revision;
  if (!newerAlreadyObserved) latestRevision = revision;
  acknowledgedFingerprint = pushedFingerprint;
  localFingerprint = currentFingerprint();
  state.value.remoteRevision = latestRevision;
  state.value.remoteUpdatedAt = newerAlreadyObserved ? state.value.remoteUpdatedAt : updatedAt;
  state.value.remoteChanged = newerAlreadyObserved;
  state.value.externalChange = false;
  state.value.localDirty = Boolean(localFingerprint && localFingerprint !== pushedFingerprint) || newerAlreadyObserved;
  state.value.lastCheckedAt = new Date().toISOString();
  if (!newerAlreadyObserved) enableAutomaticSync();
  else disableAutomaticSync();
  setMessage(newerAlreadyObserved
    ? '本次推送已确认，但随后又观察到更高的云端 revision。请重新读取并比较，不能用旧响应覆盖较新状态。'
    : (state.value.localDirty
      ? '云端已确认本次快照；较新的本机修改会继续自动推送。'
      : '本地工作区已通过 revision 校验保存到云端；后续修改会自动同步。'));
  if (!newerAlreadyObserved && state.value.localDirty) scheduleAutomaticPush(WORKSPACE_AUTO_PUSH_FOLLOWUP_MS);
}

export function acknowledgeExternalWorkspaceImport() {
  disableAutomaticSync();
  localFingerprint = currentFingerprint();
  state.value.externalChange = false;
  state.value.localDirty = Boolean(localFingerprint && localFingerprint !== acknowledgedFingerprint);
  state.value.remoteChanged = false;
  setMessage('外部工作区快照已导入本机；请重新读取云端版本并人工比较。');
}

/**
 * A reset is a new local snapshot, not an external import. Preserve a previously
 * verified auto-sync baseline so the empty workspace can be uploaded through the
 * normal revision CAS. If Realtime observed another version during the reset,
 * keep that conflict visible and do not schedule a push.
 */
export function acknowledgeWorkspaceReset() {
  localFingerprint = currentFingerprint();
  state.value.localDirty = Boolean(localFingerprint && localFingerprint !== acknowledgedFingerprint);
  state.value.lastCheckedAt = new Date().toISOString();

  if (state.value.remoteChanged || state.value.externalChange || state.value.passwordRecovery) {
    setMessage('工作区已重置并留存本机恢复快照，但同步期间检测到云端或其他标签页变化。自动推送已暂停，请重新读取并人工比较。');
    return;
  }

  if (state.value.autoSyncEnabled && state.value.remoteRevision !== null && state.value.remoteRevision > 0) {
    setMessage('工作区已重置并留存本机恢复快照。空工作区将按当前已确认的云端 revision 自动推送，提交仍受 compare-and-swap 保护。');
    if (state.value.localDirty) scheduleAutomaticPush(WORKSPACE_AUTO_PUSH_FOLLOWUP_MS);
    return;
  }

  setMessage('工作区已重置并留存本机恢复快照。当前没有已确认的云端自动同步基线；请先读取并核对云端版本，首次迁移仍需手动确认。');
}

export async function pushWorkspaceWithRetry(
  snapshot: WorkspaceV5,
  expectedRevision: number,
): Promise<PushResult> {
  const stableSnapshot = structuredClone(snapshot) as WorkspaceV5;
  const stableFingerprint = workspaceFingerprint(stableSnapshot);
  return retryWithBackoff(
    async () => {
      const result = await pushWorkspaceWithRevision(stableSnapshot, expectedRevision);
      if (result.status === 'conflict' && result.current
        && workspaceFingerprint(result.current.state) === stableFingerprint) {
        return {
          status: 'saved' as const,
          revision: result.current.revision,
          updatedAt: result.current.updated_at || new Date().toISOString(),
        };
      }
      return result;
    },
    {
      maxAttempts: 3,
      baseMs: 500,
      maxMs: 3000,
    },
  );
}

export function hasActiveWorkspaceDraft(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.querySelector('[data-workspace-draft="true"]')) return true;
  const active = document.activeElement;
  return Boolean(active && active.closest && active.closest('form[data-workspace-draft="true"]'));
}


export function clearPasswordRecoveryState() {
  state.value.passwordRecovery = false;
}


export function markPasswordRecoveryStarted() {
  state.value.passwordRecovery = true;
}
