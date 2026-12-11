import { readonly, ref, watch } from 'vue';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { WorkspaceV5 } from '../domain/workspace/types';
import { LEGACY_STORAGE_KEY, normalizeWorkspace, workspaceFingerprint } from '../domain/workspace/workspace-normalizer.mjs';
import { getSupabaseClient } from '../infrastructure/supabase/client';
import {
  fetchRemoteWorkspace,
  fetchRemoteWorkspaceRevision,
  getSignedInUser,
  pushWorkspaceWithRevision,
  subscribeToRemoteWorkspace,
  type PushResult,
} from './supabaseWorkspaceService';
import { getSyncRetryDelay, isNewerRemoteRevision, retryWithBackoff } from '../domain/workspace/sync-coordinator-utils.mjs';

const SYNC_CHANNEL = 'zhixing-workspace-sync-v1';
const POLL_INTERVAL_MS = 20_000;
const RETRY_BASE_MS = 4_000;
const RETRY_MAX_MS = 5 * 60 * 1000;

export interface WorkspaceSyncCoordinatorState {
  connection: 'starting' | 'local-only' | 'signed-out' | 'connecting' | 'connected' | 'reconnecting' | 'password-recovery' | 'error';
  userId: string;
  remoteRevision: number | null;
  remoteUpdatedAt: string;
  remoteChanged: boolean;
  localDirty: boolean;
  externalChange: boolean;
  retryAttempt: number;
  retryInMs: number;
  lastCheckedAt: string;
  message: string;
}

interface WorkspaceStoreAdapter {
  workspace: WorkspaceV5;
  initialized: boolean;
  markExternalWorkspaceUpdate(reason?: string): void;
}

const state = ref<WorkspaceSyncCoordinatorState>({
  connection: 'starting',
  userId: '',
  remoteRevision: null,
  remoteUpdatedAt: '',
  remoteChanged: false,
  localDirty: false,
  externalChange: false,
  retryAttempt: 0,
  retryInMs: 0,
  lastCheckedAt: '',
  message: '正在初始化本地同步协调器…',
});

export const workspaceSyncState = readonly(state);

const PASSWORD_RECOVERY_SESSION_KEY = 'zhixing-workspace-next.password-recovery.v1';

function readPasswordRecoveryMarker(): boolean {
  try { return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(PASSWORD_RECOVERY_SESSION_KEY) === '1'; }
  catch { return false; }
}

function setPasswordRecovery(active: boolean): void {
  try {
    if (active) sessionStorage.setItem(PASSWORD_RECOVERY_SESSION_KEY, '1');
    else sessionStorage.removeItem(PASSWORD_RECOVERY_SESSION_KEY);
  } catch { /* Browser storage may be unavailable; the in-memory guard still applies. */ }
  passwordRecoveryMode.value = active;
}

/** True while the browser holds a Supabase password recovery session. */
export const passwordRecoveryMode = ref(readPasswordRecoveryMarker());


let store: WorkspaceStoreAdapter | null = null;
let started = false;
let activeClient: SupabaseClient | null = null;
let unsubscribeAuth: (() => void) | null = null;
let unsubscribeRemote: (() => Promise<void>) | null = null;
let pollTimer: number | null = null;
let retryTimer: number | null = null;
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

function clearRuntimeTimers() {
  if (pollTimer !== null) window.clearInterval(pollTimer);
  if (retryTimer !== null) window.clearTimeout(retryTimer);
  pollTimer = null;
  retryTimer = null;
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

function onWorkspaceFingerprintChanged(nextFingerprint: string, previousFingerprint: string) {
  if (!store || !store.initialized || !previousFingerprint || nextFingerprint === previousFingerprint) return;
  localFingerprint = nextFingerprint;
  if (acknowledgedFingerprint && acknowledgedFingerprint === nextFingerprint) {
    state.value.localDirty = false;
    setMessage('本地工作区与最近确认的云端快照一致。');
  } else {
    state.value.localDirty = true;
    setMessage('本地工作区已保存；云端推送仍需在设置页明确确认。');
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
  if (!started || expectedGeneration !== generation || !activeUserId || retryTimer !== null || passwordRecoveryMode.value) return;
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
  if (remoteFingerprint && localNow && remoteFingerprint === localNow) {
    acknowledgedFingerprint = localNow;
    state.value.localDirty = false;
    state.value.remoteChanged = false;
    setMessage('云端已确认与本地相同的工作区快照（revision ' + revision + '）。');
    return;
  }

  state.value.remoteChanged = true;
  state.value.localDirty = state.value.localDirty || Boolean(localNow && acknowledgedFingerprint && localNow !== acknowledgedFingerprint);
  setMessage(state.value.localDirty
    ? '本地与云端都出现了新变化。自动覆盖已禁止，请读取云端版本并人工比较。'
    : '检测到云端新版本（revision ' + revision + '）。请在设置页读取并比较，不会自动覆盖本地数据。');
}

async function pollRemoteRevision(expectedGeneration: number) {
  const expectedUserId = activeUserId;
  if (!started || expectedGeneration !== generation || !expectedUserId || document.hidden || passwordRecoveryMode.value) return;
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
  if (!started || expectedGeneration !== generation || !expectedUserId || passwordRecoveryMode.value) return;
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
          setMessage('云端变更监听已连接；本地保存与云端覆盖仍受版本校验保护。');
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
  if (passwordRecoveryMode.value) return;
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
    setMessage('云端版本已读取；本地保存仍需由用户明确推送。');
  }
}

async function runCoordinatorRefresh(expectedGeneration: number): Promise<void> {
  if (!started || expectedGeneration !== generation || passwordRecoveryMode.value) return;
    let client: SupabaseClient | null;
    try { client = await getSupabaseClient(); }
    catch (error) {
      state.value.connection = 'error';
      setMessage('加载 Supabase 客户端失败：' + String((error as Error)?.message || error));
      return;
    }
    if (expectedGeneration !== generation || passwordRecoveryMode.value) return;
    if (client !== activeClient) {
      if (unsubscribeAuth) unsubscribeAuth();
      unsubscribeAuth = null;
      await closeRemoteSubscription();
      clearRuntimeTimers();
      activeClient = client;
      activeUserId = '';
      latestRevision = null;
      if (client) {
        const auth = client.auth.onAuthStateChange((event, session) => {
          if (event === 'PASSWORD_RECOVERY') {
            setPasswordRecovery(true);
            clearRuntimeTimers();
            activeUserId = '';
            state.value.connection = 'password-recovery';
            state.value.userId = session?.user?.id || '';
            state.value.remoteRevision = null;
            state.value.remoteChanged = false;
            state.value.externalChange = false;
            setMessage('Supabase 密码重置链接已验证。请设置新密码；密码恢复期间已暂停云端同步监听。');
            void closeRemoteSubscription();
            return;
          }
          if (event === 'USER_UPDATED' || event === 'SIGNED_IN' || (event === 'INITIAL_SESSION' && !session)) {
            setPasswordRecovery(false);
          }
          window.setTimeout(() => {
            if (!passwordRecoveryMode.value) void refreshCoordinator();
          }, 0);
        });
        unsubscribeAuth = () => auth.data.subscription.unsubscribe();
      }
    }
    if (!client) {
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
    retryAttempt: 0,
    retryInMs: 0,
    lastCheckedAt: '',
    message: '同步协调器已停止。',
  };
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
  setMessage(newerAlreadyObserved
    ? '读取期间又观察到更高的云端 revision。当前读取结果已过期，请重新读取。'
    : '已读取云端 revision ' + revision + '；推送仍会执行 compare-and-swap 校验。');
}

export function markRemoteWorkspaceConflict(revision: number | null, updatedAt: string | null = '') {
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
  setMessage(newerAlreadyObserved
    ? '本机已应用 revision ' + revision + '，但随后又观察到更高的云端版本。请重新读取最新版本。'
    : (state.value.localDirty
      ? '云端快照已应用，但本地随后仍有新修改，请检查后再推送。'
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
  setMessage(newerAlreadyObserved
    ? '本次推送已确认，但随后又观察到更高的云端 revision。请重新读取并比较，不能用旧响应覆盖较新状态。'
    : (state.value.localDirty
      ? '云端已确认本次快照；推送期间本地又有新修改，仍待下一次人工推送。'
      : '本地工作区已通过 revision 校验保存到云端。'));
}

export function acknowledgeExternalWorkspaceImport() {
  localFingerprint = currentFingerprint();
  state.value.externalChange = false;
  state.value.localDirty = Boolean(localFingerprint && localFingerprint !== acknowledgedFingerprint);
  state.value.remoteChanged = false;
  setMessage('外部工作区快照已导入本机；请重新读取云端版本并人工比较。');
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
