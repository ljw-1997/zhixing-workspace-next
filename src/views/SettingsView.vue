<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useWorkspaceStore } from '../stores/workspace';
import { clearSupabaseConfig, hasSupabaseConfig, readSupabaseConfig, saveSupabaseConfig } from '../infrastructure/supabase/config';
import {
  fetchRemoteWorkspace,
  fetchRemoteWorkspaceRevision,
  getSignedInUser,
  signInWithPassword,
  signOut,
  signUpWithPassword,
  requestPasswordReset,
  updateSignedInPassword,
  fetchProjectUsage,
  type ProjectUsage,
} from '../services/supabaseWorkspaceService';
import { exportJsonBackup } from '../services/workspaceMigration';
import { inspectMediaRepository, type MediaInventoryReport } from '../services/mediaRepository';
import { createWorkspaceZipBackup, restoreWorkspaceZipBackup } from '../services/workspaceZipBackupService';
import { prepareWorkspaceMediaForCloud, acknowledgePreparedWorkspaceMedia } from '../services/workspaceMediaSyncService';
import CloudMediaInventory from '../components/settings/CloudMediaInventory.vue';
import { getWorkspaceRow } from '../infrastructure/db/workspaceRepository';
import { workspaceFingerprint } from '../domain/workspace/workspace-normalizer.mjs';
import { getWorkspaceResetPolicy } from '../domain/workspace/reset-policy.mjs';
import {
  acknowledgeExternalWorkspaceImport,
  acknowledgeWorkspaceReset,
  acknowledgeLocalWorkspacePush,
  beginManualWorkspaceSync,
  endManualWorkspaceSync,
  acknowledgeRemoteWorkspace,
  hasActiveWorkspaceDraft,
  markRemoteRevisionReviewed,
  markRemoteWorkspaceConflict,
  pushWorkspaceWithRetry,
  refreshWorkspaceSyncCoordinator,
  clearPasswordRecoveryState,
  workspaceSyncState,
} from '../services/workspaceSyncCoordinator';
import type { User } from '@supabase/supabase-js';

const store = useWorkspaceStore();
const syncState = workspaceSyncState;
const legacyHref = `${import.meta.env.BASE_URL}legacy/`;
const config = ref(readSupabaseConfig());
const configured = ref(hasSupabaseConfig());
const email = ref('');
const password = ref('');
const user = ref<User | null>(null);
const remoteRevision = ref<number | null>(null);
const remoteUpdatedAt = ref('');
const busy = ref(false);
const notice = ref('');
const error = ref('');
const authMessage = ref('');
const mediaInventory = ref<MediaInventoryReport | null>(null);
const mediaInventoryBusy = ref(false);
const mediaInventoryError = ref('');
const zipBusy = ref(false);
const zipProgress = ref('');
const profileNameDraft = ref('');
const profileNameDirty = ref(false);
const newPassword = ref('');
const confirmNewPassword = ref('');
const capacityUsage = ref<ProjectUsage | null>(null);
const capacityBusy = ref(false);
const capacityError = ref('');
let capacityTimer: number | null = null;
let capacityRequestEpoch = 0;

const signedIn = computed(() => Boolean(user.value));
const sourceLabels: Record<string, string> = {
  fresh: '新建的本地工作区',
  'legacy-localStorage': '从旧版浏览器本地数据迁移',
  'json-import': '从 JSON 备份导入',
  'zip-import': '从完整 ZIP 媒体备份恢复',
  'remote-pull': '从云端工作区恢复',
};
const sourceLabel = computed(() => sourceLabels[store.source] || store.source);

function getCurrentResetPolicy() {
  return getWorkspaceResetPolicy({
    busy: busy.value || zipBusy.value,
    legacyUpdateAvailable: store.legacyUpdateAvailable,
    recoveryRequired: store.recoveryRequired,
    remoteChanged: syncState.value.remoteChanged,
    externalChange: syncState.value.externalChange,
    autoPushInFlight: syncState.value.autoPushInFlight,
    hasActiveDraft: hasActiveWorkspaceDraft(),
    autoSyncEnabled: syncState.value.autoSyncEnabled,
    remoteRevision: syncState.value.remoteRevision,
  });
}
const resetPolicy = computed(getCurrentResetPolicy);


watch(() => store.workspace.profileName, (value) => {
  if (!profileNameDirty.value) profileNameDraft.value = String(value || '朋友');
}, { immediate: true });


function clearMessages() { notice.value = ''; error.value = ''; }

async function resetWorkspace() {
  clearMessages();
  const policy = getCurrentResetPolicy();
  if (!policy.canReset) {
    error.value = policy.blockedReason;
    return;
  }

  const impact = policy.willSyncToCloud
    ? '当前已建立云端自动同步基线。重置后，空工作区会在同步保护检查通过后自动推送到该账号云端，其他设备也会看到空工作区。'
    : '当前没有可用的云端自动推送基线。本次只重置此浏览器的工作区，不会直接删除或覆盖云端数据。';

  const confirmation = [
    '确定恢复初始数据吗？',
    '此操作会清空当前工作区中的日常记录、记账数据、知识卡片、资源收藏和个人称呼。',
    '重置前的完整工作区会保存为本机恢复快照留档；这不是可下载的备份，也不能替代完整 ZIP 备份。',
    '本次重置不会立即删除附件原件。本地孤儿附件会在 60 秒宽限和完整引用核验后安全回收；云端孤儿对象仍需人工确认后清理。',
    impact,
    '建议先导出完整 ZIP 备份。此操作不能通过普通撤销恢复。',
  ].join('\n\n');
  if (!window.confirm(confirmation)) return;

  if (!beginManualWorkspaceSync()) {
    error.value = '自动推送正在进行，请等待当前提交完成后再重置。';
    return;
  }

  clearMessages();
  busy.value = true;
  try {
    const baseline = await getWorkspaceRow();
    if (!baseline) throw new Error('本地工作区尚未初始化，不能执行重置。');
    // The store uses IndexedDB fingerprint compare-and-swap and records the old
    // workspace in the Recovery table in the same transaction.
    await store.resetWorkspace(baseline.fingerprint);
    acknowledgeWorkspaceReset();
    remoteRevision.value = null;
    remoteUpdatedAt.value = '';
    notice.value = policy.willSyncToCloud
      ? '工作区已重置。重置前的完整数据已保存为本机恢复快照；空工作区将按当前已确认的云端 revision 自动同步。附件原件未被删除。'
      : '此浏览器的工作区已重置。重置前的完整数据已保存为本机 Recovery snapshot；云端数据未被直接修改。附件原件未被删除。';
  } catch (cause) {
    error.value = (cause as Error).message || '工作区重置失败。';
  } finally {
    endManualWorkspaceSync();
    busy.value = false;
  }
}

async function saveProfileName() {
  if (busy.value) return;
  clearMessages();
  busy.value = true;
  try {
    const clean = String(profileNameDraft.value || '').trim().slice(0, 30) || '朋友';
    await store.updateProfileName(clean);
    profileNameDraft.value = clean;
    profileNameDirty.value = false;
    notice.value = '个人显示称呼已保存。';
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '保存个人偏好失败。';
  } finally {
    busy.value = false;
  }
}

function formatDate(value: string): string {
  if (!value) return '暂无';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}
function formatBytes(value: number | undefined): string {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
async function refreshMediaInventory() {
  mediaInventoryBusy.value = true;
  mediaInventoryError.value = '';
  try { mediaInventory.value = await inspectMediaRepository(); }
  catch (cause) { mediaInventoryError.value = (cause as Error).message || '媒体库盘点失败。'; }
  finally { mediaInventoryBusy.value = false; }
}

async function sendPasswordRecoveryEmail() {
  clearMessages();
  const targetEmail = email.value.trim();
  if (!targetEmail) {
    error.value = '请先填写需要重置密码的邮箱地址。';
    return;
  }
  busy.value = true;
  try {
    await requestPasswordReset(targetEmail);
    authMessage.value = '如该邮箱对应有效账号且项目允许发送邮件，密码重置链接将发送至邮箱。请检查收件箱和垃圾邮件。';
  } catch (cause) {
    error.value = (cause as Error).message || '密码重置邮件发送失败。';
  } finally {
    busy.value = false;
  }
}

async function saveRecoveredPassword() {
  clearMessages();
  if (newPassword.value.length < 8) {
    error.value = '新密码至少需要 8 个字符。';
    return;
  }
  if (newPassword.value !== confirmNewPassword.value) {
    error.value = '两次输入的新密码不一致。';
    return;
  }
  busy.value = true;
  try {
    await updateSignedInPassword(newPassword.value);
    newPassword.value = '';
    confirmNewPassword.value = '';
    clearPasswordRecoveryState();
    authMessage.value = '密码已成功更新。请妥善保管新密码。';
    await refreshAuth();
  } catch (cause) {
    error.value = (cause as Error).message || '密码更新失败。';
  } finally {
    busy.value = false;
  }
}

async function refreshCapacityUsage(silent = false) {
  const ownerId = user.value?.id || '';
  if (!ownerId || capacityBusy.value) return;
  const requestEpoch = ++capacityRequestEpoch;
  capacityBusy.value = true;
  if (!silent) capacityError.value = '';
  try {
    const result = await fetchProjectUsage();
    if (requestEpoch === capacityRequestEpoch && user.value?.id === ownerId) {
      capacityUsage.value = result;
      capacityError.value = '';
    }
  } catch (cause) {
    if (requestEpoch === capacityRequestEpoch && user.value?.id === ownerId) {
      capacityError.value = (cause as Error).message || 'Supabase 容量查询失败。';
    }
  } finally {
    if (requestEpoch === capacityRequestEpoch) capacityBusy.value = false;
  }
}

async function refreshAuth() {
  if (!configured.value) {
    user.value = null;
    await refreshWorkspaceSyncCoordinator();
    return;
  }
  user.value = await getSignedInUser();
  await refreshWorkspaceSyncCoordinator();
}

watch(() => user.value?.id, (ownerId) => {
  capacityRequestEpoch += 1;
  capacityBusy.value = false;
  capacityUsage.value = null;
  capacityError.value = '';
  if (capacityTimer !== null) window.clearInterval(capacityTimer);
  capacityTimer = null;
  if (ownerId) {
    void refreshCapacityUsage();
    capacityTimer = window.setInterval(() => { void refreshCapacityUsage(true); }, 60_000);
  }
}, { immediate: true });

watch(() => syncState.value.remoteChanged, (changed) => {
  if (!changed) return;
  remoteRevision.value = syncState.value.remoteRevision;
  remoteUpdatedAt.value = syncState.value.remoteUpdatedAt;
  notice.value = syncState.value.message;
});

watch(() => syncState.value.externalChange, (changed) => {
  if (!changed) return;
  remoteRevision.value = null;
  notice.value = syncState.value.message;
});

async function saveConfig() {
  clearMessages(); busy.value = true;
  try {
    saveSupabaseConfig(config.value);
    configured.value = true;
    await refreshAuth();
    notice.value = 'Supabase 配置已保存。当前仅保存公开 URL 和 publishable/anon key。';
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}

async function removeConfig() {
  if (!window.confirm('移除 Supabase 配置？本地工作区不会删除，云端数据也不会被删除。')) return;
  clearMessages(); busy.value = true;
  try {
    clearSupabaseConfig(); config.value = { url: '', publishableKey: '' };
    configured.value = false; user.value = null; remoteRevision.value = null;
    await refreshWorkspaceSyncCoordinator();
    notice.value = 'Supabase 配置已从此浏览器移除；本地数据保持不变。';
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}

async function login() {
  clearMessages(); busy.value = true;
  try {
    user.value = await signInWithPassword(email.value.trim(), password.value);
    password.value = '';
    await refreshWorkspaceSyncCoordinator();
    authMessage.value = '登录成功。';
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}

async function register() {
  clearMessages(); busy.value = true;
  try {
    const result = await signUpWithPassword(email.value.trim(), password.value);
    user.value = result.user;
    password.value = '';
    authMessage.value = result.needsEmailConfirmation
      ? '注册请求已提交，请先到邮箱完成验证，再返回登录。'
      : '注册成功。';
    if (user.value) await refreshWorkspaceSyncCoordinator();
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}

async function logout() {
  clearMessages(); busy.value = true;
  try {
    await signOut(); user.value = null; remoteRevision.value = null;
    await refreshWorkspaceSyncCoordinator();
    authMessage.value = '已退出登录。';
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}

async function inspectRemote() {
  if (syncState.value.autoPushInFlight) {
    error.value = '自动推送正在进行，请完成后再读取云端版本。';
    return;
  }
  clearMessages(); busy.value = true;
  try {
    const remote = await fetchRemoteWorkspace();
    const latestMeta = await fetchRemoteWorkspaceRevision();
    const fetchedRevision = remote?.revision ?? 0;
    const confirmedRevision = latestMeta?.revision ?? 0;
    if (fetchedRevision !== confirmedRevision) {
      remoteRevision.value = confirmedRevision;
      remoteUpdatedAt.value = latestMeta?.updated_at || '';
      markRemoteWorkspaceConflict(confirmedRevision, remoteUpdatedAt.value);
      notice.value = '读取期间云端又发生变化。本次读取结果已过期，请重新读取后再决定同步方向。';
      return;
    }
    remoteRevision.value = fetchedRevision;
    remoteUpdatedAt.value = remote?.updated_at || '';
    if (remote && workspaceFingerprint(remote.state) !== workspaceFingerprint(store.workspace)) {
      markRemoteWorkspaceConflict(remote.revision, remote.updated_at || '');
      notice.value = `已读取云端 revision ${remote.revision}，但云端内容与本地不同。系统已暂停推送，请核对后选择将云端版本应用到本机。`;
    } else {
      markRemoteRevisionReviewed(remoteRevision.value, remoteUpdatedAt.value);
      notice.value = !remote
        ? '云端目前没有工作区。下一次推送会尝试以 revision 0 创建，若并发创建则会被安全拦截。'
        : `已读取云端元数据：revision ${remote.revision}，更新时间 ${formatDate(remote.updated_at || '')}。云端内容与本地一致。`;
    }
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}

async function pullRemote() {
  if (hasActiveWorkspaceDraft()) {
    error.value = '检测到尚未提交的编辑草稿。请先保存或取消草稿，再应用云端快照。';
    return;
  }
  if (store.legacyUpdateAvailable || store.recoveryRequired) {
    error.value = '当前存在尚未处理的外部工作区更新或恢复问题。请先导入并核对本地快照。';
    return;
  }
  if (!window.confirm('确定用云端工作区替换当前本地工作区？恢复前会先检查并迁移云端旧版附件引用；若本地缺少 IndexedDB 附件原件或云端 revision 变化，恢复会取消。成功时会保留本地 Recovery snapshot。')) return;
  if (!beginManualWorkspaceSync()) {
    error.value = '自动推送正在进行，请稍后再执行云端恢复。';
    return;
  }
  clearMessages(); busy.value = true;
  try {
    const baseline = await getWorkspaceRow();
    if (!baseline) throw new Error('本地工作区尚未初始化，不能安全应用云端快照。');
    const remote = await fetchRemoteWorkspace();
    if (!remote) throw new Error('云端还没有工作区，不能执行拉取。');
    const latestMeta = await fetchRemoteWorkspaceRevision();
    if (!latestMeta || latestMeta.revision !== remote.revision) {
      throw new Error('读取云端内容期间又出现了新 revision。为避免应用过期快照，请重新读取后再拉取。');
    }
    if (syncState.value.remoteRevision !== null && syncState.value.remoteRevision > remote.revision) {
      throw new Error('同步协调器已观察到更高的云端 revision。本次拉取已取消，请重新读取最新版本。');
    }
    if (hasActiveWorkspaceDraft()) throw new Error('读取云端期间出现了未保存的编辑草稿，已取消拉取。');

    // Legacy cloud rows may contain inline Base64 or local IndexedDB media
    // references. Prepare those binaries first and migrate the cloud row through
    // the same revision CAS used by an explicit manual push. Existing cloud refs
    // are accepted only when they belong to the currently signed-in user.
    const prepared = await prepareWorkspaceMediaForCloud(remote.state, (progress) => {
      notice.value = progress.message;
    });
    let restoreRevision = remote.revision;
    let restoreUpdatedAt = remote.updated_at || '';
    if (prepared.changed) {
      const migration = await pushWorkspaceWithRetry(prepared.state, remote.revision);
      if (migration.status === 'conflict') {
        remoteRevision.value = migration.current?.revision ?? null;
        remoteUpdatedAt.value = migration.current?.updated_at || '';
        markRemoteWorkspaceConflict(migration.current?.revision ?? null, migration.current?.updated_at || '');
        throw new Error('云端附件迁移期间发现 revision 冲突。云端与本地数据均未被覆盖；已上传附件仍留在待核验队列，请重新读取云端版本后再恢复。');
      }
      restoreRevision = migration.revision;
      restoreUpdatedAt = migration.updatedAt;
      const confirmedMeta = await fetchRemoteWorkspaceRevision();
      if (!confirmedMeta || confirmedMeta.revision !== restoreRevision) {
        markRemoteWorkspaceConflict(confirmedMeta?.revision ?? null, confirmedMeta?.updated_at || '');
        throw new Error('云端附件迁移确认后又出现了更新的 revision。为避免应用过期数据，本次恢复已取消，请重新读取云端版本。');
      }
      // The remote row now acknowledges these exact references. Only now may
      // their pre-upload reconciliation markers be removed.
      try { await acknowledgePreparedWorkspaceMedia(prepared); }
      catch (cause) {
        notice.value = '云端附件迁移已确认，但待核验队列未能清理；附件已安全保留，将在后续维护中复核。原因：'
          + ((cause as Error).message || '未知错误');
      }
    }

    if (syncState.value.remoteRevision !== null && syncState.value.remoteRevision > restoreRevision) {
      markRemoteWorkspaceConflict(syncState.value.remoteRevision, syncState.value.remoteUpdatedAt);
      throw new Error('媒体准备期间协调器观察到更高的云端 revision。本次恢复已取消，请重新读取最新版本。');
    }
    if (hasActiveWorkspaceDraft()) throw new Error('媒体准备期间出现了未保存的编辑草稿，已取消恢复。');

    await store.applyRemote(prepared.state, baseline.fingerprint);
    acknowledgeRemoteWorkspace(restoreRevision, restoreUpdatedAt, workspaceFingerprint(store.workspace));
    remoteRevision.value = syncState.value.remoteRevision ?? restoreRevision;
    remoteUpdatedAt.value = syncState.value.remoteUpdatedAt || restoreUpdatedAt;
    const mediaSummary = prepared.mediaStats.localObjects
      ? `附件 ${prepared.mediaStats.uploadedObjects} 个新上传、${prepared.mediaStats.reusedObjects} 个按二进制校验复用。`
      : '';
    notice.value = prepared.changed
      ? `云端工作区已应用到本地（revision ${restoreRevision}）。${mediaSummary}云端旧附件引用已通过 revision CAS 迁移；本地替换前版本已保存为 Recovery snapshot。`
      : `云端工作区已应用到本地（revision ${restoreRevision}）。替换前的本地状态已保存为 Recovery snapshot。`;
  } catch (cause) { error.value = (cause as Error).message; }
  finally {
    endManualWorkspaceSync();
    busy.value = false;
  }
}

async function overwriteRemoteWithLocal() {
  if (!syncState.value.remoteChanged) {
    error.value = '当前没有待处理的云端版本冲突。请先读取云端版本。';
    return;
  }
  if (store.legacyUpdateAvailable || store.recoveryRequired || syncState.value.externalChange) {
    error.value = '检测到跨标签页更新或本地恢复保护。请先导入并核对最新快照，不能覆盖云端。';
    return;
  }
  if (hasActiveWorkspaceDraft()) {
    error.value = '检测到尚未提交的编辑草稿。请先保存或取消草稿，再覆盖云端。';
    return;
  }
  if (remoteRevision.value === null || remoteRevision.value < 1) {
    error.value = '请先重新读取云端版本，确认有效 revision 后再决定覆盖方向。';
    return;
  }

  const expectedRevision = remoteRevision.value;
  if (!window.confirm(
    `确定用当前本机工作区覆盖云端 revision ${expectedRevision}？其他设备尚未同步的更改可能丢失。系统会重新核对云端 revision，并使用 compare-and-swap 防止覆盖更新版本。建议先导出完整 ZIP 备份。`,
  )) return;
  if (!beginManualWorkspaceSync()) {
    error.value = '自动推送正在进行，请等待当前提交完成后再执行冲突处理。';
    return;
  }

  clearMessages();
  busy.value = true;
  try {
    // Re-read both the full row and its metadata after explicit user approval.
    // A revision mismatch means the version the user reviewed is already stale.
    const [remote, latestMeta] = await Promise.all([
      fetchRemoteWorkspace(),
      fetchRemoteWorkspaceRevision(),
    ]);
    const fetchedRevision = remote?.revision ?? 0;
    const confirmedRevision = latestMeta?.revision ?? 0;
    if (!latestMeta || fetchedRevision !== confirmedRevision || confirmedRevision !== expectedRevision) {
      remoteRevision.value = confirmedRevision;
      remoteUpdatedAt.value = latestMeta?.updated_at || remote?.updated_at || '';
      markRemoteWorkspaceConflict(confirmedRevision, remoteUpdatedAt.value);
      throw new Error('用户确认后云端 revision 又发生变化。本次没有覆盖云端，请重新读取最新版本并再次选择覆盖方向。');
    }
    if (!remote) throw new Error('云端工作区已不存在，本次覆盖已停止。请重新读取云端状态。');

    const snapshot = structuredClone(store.workspace);
    const originalFingerprint = workspaceFingerprint(snapshot);
    const durableBeforePrepare = await getWorkspaceRow();
    if (!durableBeforePrepare || durableBeforePrepare.fingerprint !== originalFingerprint) {
      throw new Error('本机持久化工作区与当前页面内容不一致。为避免上传旧快照，本次覆盖已取消，请刷新并核对数据。');
    }

    const prepared = await prepareWorkspaceMediaForCloud(snapshot, (progress) => {
      notice.value = progress.message;
    });
    if (workspaceFingerprint(store.workspace) !== originalFingerprint) {
      throw new Error('准备附件期间本机工作区发生了变化。本次云端覆盖已取消，已准备的附件会保留供后续核验。');
    }
    const durableBeforeCas = await getWorkspaceRow();
    if (!durableBeforeCas || durableBeforeCas.fingerprint !== originalFingerprint) {
      throw new Error('提交前发现本机 IndexedDB 工作区已被其他标签页更新。本次云端覆盖已取消。');
    }
    if (syncState.value.externalChange || store.legacyUpdateAvailable || store.recoveryRequired) {
      throw new Error('提交前检测到本机外部更新或恢复保护。本次云端覆盖已取消。');
    }
    const finalMeta = await fetchRemoteWorkspaceRevision();
    if (!finalMeta || finalMeta.revision !== expectedRevision) {
      remoteRevision.value = finalMeta?.revision ?? null;
      remoteUpdatedAt.value = finalMeta?.updated_at || '';
      markRemoteWorkspaceConflict(finalMeta?.revision ?? null, remoteUpdatedAt.value);
      throw new Error('附件准备期间云端 revision 已变化。本次未覆盖云端，请重新读取并比较。');
    }

    const result = await pushWorkspaceWithRetry(prepared.state, expectedRevision);
    if (result.status === 'conflict') {
      remoteRevision.value = result.current?.revision ?? null;
      remoteUpdatedAt.value = result.current?.updated_at || '';
      markRemoteWorkspaceConflict(result.current?.revision ?? null, result.current?.updated_at || '');
      notice.value = '最终 compare-and-swap 检测到更新的云端版本，本次覆盖被拒绝。请重新读取后再次比较。';
      return;
    }

    let reconciliationWarning = '';
    try { await acknowledgePreparedWorkspaceMedia(prepared); }
    catch (cause) {
      reconciliationWarning = ' 云端已确认，但本地待核验附件队列尚未清理；附件已保留，可在媒体资产盘点中复核。'
        + ((cause as Error).message || '');
    }
    let localReferencesRewritten = !prepared.changed;
    let localRewriteError = '';
    if (prepared.changed) {
      try {
        await store.applyMediaReferenceRewrite(prepared.state, prepared.originalFingerprint);
        localReferencesRewritten = workspaceFingerprint(store.workspace) === prepared.fingerprint;
      } catch (cause) {
        localRewriteError = (cause as Error).message || '本地媒体引用替换未能完成。';
      }
    }
    acknowledgeLocalWorkspacePush(result.revision, result.updatedAt, prepared.fingerprint);
    remoteRevision.value = syncState.value.remoteRevision ?? result.revision;
    remoteUpdatedAt.value = syncState.value.remoteUpdatedAt || result.updatedAt;
    const mediaSummary = prepared.mediaStats.localObjects
      ? `附件 ${prepared.mediaStats.uploadedObjects} 个新上传、${prepared.mediaStats.reusedObjects} 个按二进制校验复用。`
      : '';
    notice.value = localReferencesRewritten
      ? `本机版本已成功覆盖云端，云端 revision 更新为 ${result.revision}。 ${mediaSummary}${prepared.changed ? '本机媒体引用已切换为云端地址；原始 IndexedDB 附件保留用于离线和恢复。' : ''}${reconciliationWarning}`
      : `云端已确认本机版本（revision ${result.revision}），但本机媒体引用尚未替换；本机数据和附件原件均已保留。请重新读取后再同步。${localRewriteError ? '原因：' + localRewriteError : ''}${reconciliationWarning}`;
  } catch (cause) {
    error.value = (cause as Error).message || '本机版本覆盖云端失败。';
  } finally {
    endManualWorkspaceSync();
    busy.value = false;
  }
}

async function pushLocal() {
  if (store.legacyUpdateAvailable || store.recoveryRequired || syncState.value.externalChange || syncState.value.remoteChanged) {
    error.value = '检测到外部工作区更新或恢复保护。请先导入并核对最新快照，不能推送当前旧版本。';
    return;
  }
  if (hasActiveWorkspaceDraft()) {
    error.value = '检测到尚未提交的编辑草稿。请先保存或取消草稿，再推送工作区。';
    return;
  }
  if (remoteRevision.value === null) {
    error.value = '请先点击“读取云端版本”，确认当前 revision 后再推送。';
    return;
  }
  if (!window.confirm(`将当前本地工作区推送到云端？使用 revision ${remoteRevision.value} 做并发校验；如果云端已变化，本次操作会拒绝覆盖。`)) return;
  if (!beginManualWorkspaceSync()) {
    error.value = '自动推送正在进行，请等待当前提交完成后再执行手动推送。';
    return;
  }
  clearMessages(); busy.value = true;
  try {
    const snapshot = structuredClone(store.workspace);
    const prepared = await prepareWorkspaceMediaForCloud(snapshot, (progress) => {
      notice.value = progress.message;
    });
    const result = await pushWorkspaceWithRetry(prepared.state, remoteRevision.value);
    if (result.status === 'conflict') {
      remoteRevision.value = null;
      remoteUpdatedAt.value = result.current?.updated_at || '';
      markRemoteWorkspaceConflict(result.current?.revision ?? null, result.current?.updated_at || '');
      notice.value = '检测到云端 revision 冲突，未覆盖云端数据。已上传的附件仍保留在云端核验队列；请重新读取云端版本并人工比较后再决定。';
    } else {
      let reconciliationWarning = '';
      try { await acknowledgePreparedWorkspaceMedia(prepared); }
      catch (cause) {
        reconciliationWarning = ' 云端已确认，但本地待核验队列未能清理；请重新盘点后处理。'
          + ((cause as Error).message || '');
      }
      let localReferencesRewritten = !prepared.changed;
      let localRewriteError = '';
      if (prepared.changed) {
        try {
          await store.applyMediaReferenceRewrite(prepared.state, prepared.originalFingerprint);
          localReferencesRewritten = workspaceFingerprint(store.workspace) === prepared.fingerprint;
        } catch (cause) {
          localRewriteError = (cause as Error).message || '本地引用替换未能完成。';
        }
      }
      acknowledgeLocalWorkspacePush(result.revision, result.updatedAt, prepared.fingerprint);
      remoteRevision.value = syncState.value.remoteRevision ?? result.revision;
      remoteUpdatedAt.value = syncState.value.remoteUpdatedAt || result.updatedAt;
      const mediaSummary = prepared.mediaStats.localObjects
        ? `附件 ${prepared.mediaStats.uploadedObjects} 个新上传、${prepared.mediaStats.reusedObjects} 个按二进制校验复用。`
        : '';
      notice.value = localReferencesRewritten
        ? `本地工作区已推送成功，云端 revision 更新为 ${result.revision}。 ${mediaSummary}${prepared.changed ? '本地媒体引用已切换为云端地址；原始 IndexedDB 附件保留用于离线和恢复。' : ''}${reconciliationWarning}`
        : `云端已确认 revision ${result.revision}，但本地媒体引用尚未替换；本地数据与附件原件均已保留。请重新读取云端版本后再同步。${localRewriteError ? '原因：' + localRewriteError : ''}${reconciliationWarning}`;
    }
  } catch (cause) { error.value = (cause as Error).message; }
  finally {
    endManualWorkspaceSync();
    busy.value = false;
  }
}

async function exportBackup() {
  clearMessages();
  try {
    const blob = await exportJsonBackup(store.workspace);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = `zhixing-workspace-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link); link.click(); link.remove(); URL.revokeObjectURL(url);
    notice.value = 'JSON 工作区备份已生成。JSON 仅保存结构化数据与媒体引用；需要完整归档图片和附件，请使用本页“导出完整 ZIP 备份”。';
  } catch (cause) { error.value = (cause as Error).message; }
}

async function importJson(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  clearMessages(); busy.value = true;
  try {
    if (file.size > 100 * 1024 * 1024) throw new Error('JSON 备份超过 100 MiB 安全上限，请改用本页“导入完整 ZIP”恢复。');
    const raw = await file.text();
    if (!window.confirm('导入 JSON 会替换当前本地工作区。替换前将自动保存恢复快照。媒体附件不包含在 JSON 中。继续吗？')) return;
    await store.importJson(raw);
    acknowledgeExternalWorkspaceImport();
    remoteRevision.value = null;
    notice.value = 'JSON 数据已导入并通过 Schema v5 校验。';
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; input.value = ''; }
}

async function exportFullZip() {
  clearMessages();
  if (store.legacyUpdateAvailable || store.recoveryRequired) {
    error.value = '当前工作区存在尚未处理的旧版更新或恢复问题。请先处理数据提示，再生成完整 ZIP 备份。';
    return;
  }
  zipBusy.value = true;
  zipProgress.value = '正在准备工作区快照…';
  try {
    const blob = await createWorkspaceZipBackup(store.workspace, (progress) => { zipProgress.value = progress.message; });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `zhixing-workspace-full-backup-${new Date().toISOString().slice(0, 10)}.zip`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    notice.value = `完整 ZIP 备份已生成（${formatBytes(blob.size)}）。归档包含工作区数据及已引用的本地/云端附件二进制。`;
  } catch (cause) {
    error.value = (cause as Error).message || '完整 ZIP 备份生成失败。';
  } finally {
    zipBusy.value = false;
    zipProgress.value = '';
  }
}

async function importFullZip(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  clearMessages();
  zipBusy.value = true;
  zipProgress.value = '正在读取备份…';
  try {
    const baseline = await getWorkspaceRow();
    const expectedFingerprint = baseline?.fingerprint ?? null;
    if (expectedFingerprint === null && !store.recoveryRequired) {
      throw new Error('当前 IndexedDB 工作区尚未初始化完成，不能安全执行完整 ZIP 恢复。请刷新页面后重试。');
    }
    if (!window.confirm('导入完整 ZIP 会替换当前本地工作区，并恢复归档中的附件。替换前会自动保存本地恢复快照；导入过程不会自动推送云端。请确认其他标签页和编辑窗口已保存或关闭。继续吗？')) return;
    const result = await restoreWorkspaceZipBackup(
      file,
      expectedFingerprint,
      (restoredState, reviewedFingerprint) => store.restoreFromFullZip(restoredState, reviewedFingerprint),
      (progress) => { zipProgress.value = progress.message; },
    );
    remoteRevision.value = null;
    await refreshMediaInventory();
    notice.value = `完整 ZIP 恢复成功：${result.noteCount} 张知识卡片、${result.mediaCount} 个附件（${formatBytes(result.mediaBytes)}）。${result.reusedMediaCount ? `复用了 ${result.reusedMediaCount} 个本机已有附件。` : ''}${result.skippedUnreferencedCount ? `跳过 ${result.skippedUnreferencedCount} 个旧版清单中的无引用附件项。` : ''}云端工作区未自动更改；需要同步时，请重新读取云端 revision 后手动推送。`;
  } catch (cause) {
    error.value = (cause as Error).message || '完整 ZIP 恢复失败。';
  } finally {
    zipBusy.value = false;
    zipProgress.value = '';
    input.value = '';
  }
}

async function importLegacy() {
  if (!window.confirm('重新读取旧版 V21.2.10 的本地快照并替换当前工作区？替换前会自动备份当前版本。')) return;
  clearMessages(); busy.value = true;
  try {
    await store.refreshFromLegacy();
    acknowledgeExternalWorkspaceImport();
    notice.value = '旧版浏览器工作区快照已重新迁入。原有附件二进制仍保存在共享 IndexedDB 媒体库中，无需重新上传或复制。';
  } catch (cause) { error.value = (cause as Error).message; }
  finally { busy.value = false; }
}

onBeforeUnmount(() => {
  capacityRequestEpoch += 1;
  if (capacityTimer !== null) window.clearInterval(capacityTimer);
  capacityTimer = null;
});

onMounted(async () => {
  void refreshMediaInventory();
  if (configured.value) {
    try { await refreshAuth(); }
    catch (cause) { error.value = `Supabase 会话读取失败：${(cause as Error).message}`; }
  }
});
</script>

<template>
  <div class="page-stack settings-page">
    <section class="panel">
      <div class="panel-heading"><div><p class="eyebrow">PERSONAL PREFERENCES</p><h2>个人显示偏好</h2></div><span class="pill pill-muted">Workspace V5</span></div>
      <div class="form-grid">
        <label>显示称呼<input v-model="profileNameDraft" type="text" maxlength="30" autocomplete="nickname" placeholder="朋友" @input="profileNameDirty = true"></label>
      </div>
      <div class="button-row"><button class="button button-primary" :disabled="busy || !profileNameDirty" @click="saveProfileName">保存偏好</button></div>
      <p class="small-note">称呼保存在本地工作区中，并随 JSON / ZIP 备份及云端同步；首页问候和右上角头像会使用此称呼。</p>
    </section>
    <section class="panel">
      <div class="panel-heading"><div><p class="eyebrow">LOCAL-FIRST DATA</p><h2>本地工作区</h2></div><span class="pill pill-green">{{ store.initialized ? '已初始化' : '初始化中' }}</span></div>
      <div class="metric-grid">
        <div><strong>{{ store.counts.records }}</strong><span>日常记录</span></div>
        <div><strong>{{ store.counts.resources }}</strong><span>资源收藏</span></div>
        <div><strong>{{ store.counts.notes }}</strong><span>知识笔记</span></div>
        <div><strong>{{ store.counts.transactions }}</strong><span>交易记录</span></div>
      </div>
      <p class="muted">当前来源：{{ sourceLabel }}。最近写入：{{ formatDate(store.lastUpdatedAt) }}。</p>
      <div v-if="store.legacyUpdateAvailable" class="inline-warning">检测到另一个标签页或完整旧版工作台已更新共享快照。系统不会自动覆盖；请确认后导入最新快照。</div>
      <div v-if="store.recoveryRequired" class="inline-warning">旧版数据需要恢复核查。请勿清理浏览器旧数据；原始内容已保存到恢复区。</div>
      <div class="button-row">
        <button class="button button-secondary" :disabled="busy" @click="importLegacy">导入最新共享快照</button>
        <button class="button button-secondary" :disabled="busy" @click="exportBackup">导出 JSON 备份</button>
        <label class="button button-secondary file-button">导入 JSON 备份<input type="file" accept="application/json,.json" @change="importJson"></label>
      </div>
      <p class="small-note">JSON 仅包含工作区结构化数据，不包含图片和附件二进制。完整 ZIP 备份会把当前笔记引用的本地与云端媒体一起归档。</p>
    </section>

    <section class="panel">
      <div class="panel-heading"><div><p class="eyebrow">FULL WORKSPACE ARCHIVE</p><h2>完整 ZIP 备份与恢复</h2></div><span class="pill pill-green">Workspace V5</span></div>
      <p class="muted">兼容 V21.2.10 的 ZIP32 无压缩归档格式，包含 manifest.json、工作区快照和被笔记正文引用的图片/附件二进制。导入会校验 ZIP 目录、每个文件的 CRC32、清单、附件路径、文件大小和工作区媒体引用。</p>
      <div class="button-row">
        <button class="button button-primary" :disabled="zipBusy || busy || store.legacyUpdateAvailable || store.recoveryRequired" @click="exportFullZip">{{ zipBusy ? '正在处理…' : '导出完整 ZIP 备份' }}</button>
        <label class="button button-secondary file-button" :class="{ 'is-disabled': zipBusy || busy }">导入完整 ZIP<input type="file" accept="application/zip,.zip" :disabled="zipBusy || busy" @change="importFullZip"></label>
      </div>
      <p v-if="zipProgress" class="small-note" role="status">{{ zipProgress }}</p>
      <p class="small-note">单个附件最大 50 MiB，完整 ZIP 最大 512 MiB，附件数量最多 9,999。登录时，恢复的媒体会上传到当前账号的私有 Storage；未登录时写入本机 IndexedDB。导入前会先暂存附件，只有工作区并发校验和原子替换成功后才保留。</p>
      <p class="small-note">恢复仅修改当前浏览器本地工作区，不会自动覆盖云端。恢复成功后如需云同步，请重新读取云端 revision 并人工确认推送。</p>
    </section>

    <section class="panel panel-subtle">
      <div class="panel-heading"><div><p class="eyebrow">WORKSPACE RESET</p><h2>恢复初始数据</h2></div><span class="pill pill-muted">需二次确认</span></div>
      <p class="muted">清空此工作区中的日常记录、记账、知识卡片、资源收藏及个人显示偏好。重置前会通过现有数据迁移事务，把完整旧工作区保存到本机 Recovery snapshot。</p>
      <p class="small-note">图片和附件二进制不会因工作区重置立即删除。回收程序会先检查当前工作区、Recovery snapshot、撤销队列、活动编辑器和跨标签页媒体租约；本地孤儿附件在 60 秒宽限和完整引用核验后安全回收。云端 Storage 对象只进入待清理队列，仍需在媒体资产盘点中经完整扫描与人工确认后清理。</p>
      <p v-if="resetPolicy.willSyncToCloud" class="inline-warning">当前已启用自动同步。确认重置后，空工作区会通过 revision compare-and-swap 推送到当前账号云端，并影响其他已登录设备。</p>
      <p v-else class="small-note">当前没有可用的云端自动推送基线；本次重置只影响此浏览器，不会直接删除云端工作区。</p>
      <p v-if="!resetPolicy.canReset" class="inline-warning">{{ resetPolicy.blockedReason }}</p>
      <div class="button-row"><button class="button button-danger-ghost" :disabled="!resetPolicy.canReset || busy || zipBusy" @click="resetWorkspace">重置整个工作区</button></div>
    </section>

    <section class="panel">
      <div class="panel-heading">
        <div><p class="eyebrow">MEDIA REPOSITORY</p><h2>媒体资产盘点</h2></div>
        <span class="pill" :class="mediaInventory?.scanComplete ? 'pill-green' : 'pill-muted'">{{ mediaInventory ? (mediaInventory.scanComplete ? '扫描完整' : '部分数据不可读') : '尚未扫描' }}</span>
      </div>
      <p class="muted">盘点当前浏览器共享的 V21.2.10 / Vue 本地附件库，并交叉检查当前工作区、旧版数据镜像、两套撤销队列及其他标签页的媒体租约。此页面只读，不会删除或迁移文件。</p>
      <div v-if="mediaInventory" class="metric-grid">
        <div><strong>{{ mediaInventory.totalItems }}</strong><span>本地媒体文件</span></div>
        <div><strong>{{ formatBytes(mediaInventory.totalBytes) }}</strong><span>本地媒体占用</span></div>
        <div><strong>{{ mediaInventory.referencedItems }}</strong><span>当前仍被引用</span></div>
        <div><strong>{{ mediaInventory.unreferencedItems }}</strong><span>未发现引用（完整扫描时）</span></div>
      </div>
      <p v-if="mediaInventory?.storageEstimate" class="small-note">浏览器站点存储估算：{{ formatBytes(mediaInventory.storageEstimate.usage) }} / {{ formatBytes(mediaInventory.storageEstimate.quota) }}。云端引用数量：{{ mediaInventory?.cloudReferenceCount ?? 0 }}（仅统计工作区引用，不代表 Storage 对象总数）。</p>
      <p v-if="mediaInventory && !mediaInventory.scanComplete" class="inline-warning">扫描不完整：为避免误判，未发现引用的文件数量已按 0 处理，不会显示为可核查的未引用文件。</p>
      <div v-if="mediaInventory?.missingLocalReferences.length" class="inline-warning">发现 {{ mediaInventory.missingLocalReferences.length }} 个正文引用在本机媒体库中找不到对应文件。可能是文件被浏览器清理、数据迁移不完整，或附件原本保存在其他设备。</div>
      <ul v-if="mediaInventory?.issues.length" class="small-note">
        <li v-for="issue in mediaInventory.issues" :key="issue">{{ issue }}</li>
      </ul>
      <div class="button-row">
        <button class="button button-secondary" :disabled="mediaInventoryBusy" @click="refreshMediaInventory">{{ mediaInventoryBusy ? '正在扫描…' : '重新扫描媒体库' }}</button>
        <span v-if="mediaInventory" class="small-note">最近扫描：{{ formatDate(mediaInventory.scannedAt) }}</span>
      </div>
      <div v-if="mediaInventory?.entries.length" class="list-panel" aria-label="本地媒体文件清单">
        <div v-for="entry in mediaInventory.entries.slice(0, 8)" :key="entry.reference" class="list-row">
          <div><h3>{{ entry.name }}</h3><p>{{ entry.type }} · {{ formatBytes(entry.size) }}</p></div>
          <small>{{ entry.referenced ? `已引用 · ${entry.referenceCount} 处` : (mediaInventory.scanComplete ? '未发现引用 · 仅供核查' : '引用状态无法判定') }}</small>
        </div>
        <p v-if="mediaInventory.entries.length > 8" class="small-note">仅展示前 8 项，共 {{ mediaInventory.entries.length }} 项。</p>
      </div>
      <p v-if="mediaInventoryError" class="error-panel" role="alert">{{ mediaInventoryError }}</p>
      <p class="small-note">重要：媒体资产盘点仍然只读，不会自动删除历史附件。建议先导出完整 ZIP 备份，再通过人工核查决定是否清理旧文件。</p>
    </section>

    <CloudMediaInventory :owner-id="user?.id || ''" />

    <section v-if="signedIn" class="panel">
      <div class="panel-heading"><div><p class="eyebrow">PROJECT CAPACITY</p><h2>Supabase 项目容量</h2></div><span class="pill" :class="capacityUsage ? 'pill-green' : 'pill-muted'">{{ capacityUsage ? '最近查询成功' : '尚未查询' }}</span></div>
      <div v-if="capacityUsage" class="metric-grid">
        <div><strong>{{ formatBytes(capacityUsage.database_bytes) }}</strong><span>PostgreSQL 数据库</span></div>
        <div><strong>{{ formatBytes(capacityUsage.workspace_table_bytes) }}</strong><span>知行台工作区表</span></div>
        <div><strong>{{ formatBytes(capacityUsage.storage_bytes) }}</strong><span>Storage 对象总量</span></div>
        <div><strong>{{ capacityUsage.storage_file_count.toLocaleString('zh-CN') }}</strong><span>Storage 文件数</span></div>
      </div>
      <p v-if="capacityUsage" class="small-note">测量时间：{{ formatDate(capacityUsage.measured_at) }}。这里是数据库/对象存储容量估算，不是 RAM 用量或账单结算数据。</p>
      <p v-if="capacityError" class="inline-warning">{{ capacityError }}</p>
      <div class="button-row"><button class="button button-secondary" :disabled="capacityBusy" @click="refreshCapacityUsage()">{{ capacityBusy ? '正在读取…' : '刷新容量用量' }}</button><span class="small-note">设置页打开且账号登录时每 60 秒刷新一次。</span></div>
    </section>

    <section class="panel">
      <div class="panel-heading"><div><p class="eyebrow">SUPABASE PROJECT</p><h2>云端连接配置</h2></div><span class="pill" :class="configured ? 'pill-green' : 'pill-muted'">{{ configured ? '已配置' : '未配置' }}</span></div>
      <div class="form-grid">
        <label>Project URL<input v-model="config.url" type="url" placeholder="https://xxxx.supabase.co" autocomplete="url"></label>
        <label>Publishable key / 旧版 anon key<input v-model="config.publishableKey" type="password" placeholder="sb_publishable_…" autocomplete="off"></label>
      </div>
      <div class="button-row"><button class="button button-primary" :disabled="busy" @click="saveConfig">保存配置并连接</button><button v-if="configured" class="button button-danger-ghost" :disabled="busy" @click="removeConfig">移除本地配置</button></div>
      <p class="small-note">只允许公开 publishable/anon key。严禁填写 service_role 或 sb_secret 密钥。此项目可离线运行；未配置 Supabase 时不会加载云端 SDK。</p>
      <div v-if="configured" class="auth-box">
        <h3>账户认证</h3>
        <template v-if="syncState.passwordRecovery">
          <p class="inline-warning">已通过邮件验证密码恢复身份。请设置新密码；不要在此处重复使用旧密码。</p>
          <div class="form-grid">
            <label>新密码<input v-model="newPassword" type="password" autocomplete="new-password" minlength="8" placeholder="至少 8 位"></label>
            <label>确认新密码<input v-model="confirmNewPassword" type="password" autocomplete="new-password" minlength="8" placeholder="再次输入新密码"></label>
          </div>
          <div class="button-row"><button class="button button-primary" :disabled="busy || newPassword.length < 8 || !confirmNewPassword" @click="saveRecoveredPassword">更新密码</button></div>
        </template>
        <template v-else-if="signedIn">
          <p>已登录：<b>{{ user?.email || user?.id }}</b></p>
          <div class="button-row"><button class="button button-secondary" :disabled="busy" @click="logout">退出登录</button><button class="button button-secondary" :disabled="busy" @click="inspectRemote">读取云端版本</button></div>
        </template>
        <template v-else>
          <div class="form-grid"><label>邮箱<input v-model="email" type="email" autocomplete="email" placeholder="name@example.com"></label><label>密码<input v-model="password" type="password" autocomplete="current-password" minlength="8" placeholder="至少 8 位"></label></div>
          <div class="button-row"><button class="button button-primary" :disabled="busy || !email || password.length < 8" @click="login">登录</button><button class="button button-secondary" :disabled="busy || !email || password.length < 8" @click="register">注册账号</button><button class="button button-secondary" :disabled="busy || !email.trim()" @click="sendPasswordRecoveryEmail">忘记密码</button></div>
          <p class="small-note">若项目启用了邮箱确认，注册后需要先完成邮件验证，再返回登录。密码找回邮件不会透露邮箱是否已注册。</p>
        </template>
        <p v-if="authMessage" class="small-note">{{ authMessage }}</p>
      </div>
    </section>

    <section v-if="signedIn" class="panel">
      <div class="panel-heading"><div><p class="eyebrow">REVISION CONTROL</p><h2>多设备同步</h2></div><span class="pill" :class="syncState.autoSyncEnabled ? 'pill-green' : 'pill-muted'">{{ syncState.autoPushInFlight ? '正在自动推送' : syncState.autoSyncEnabled ? '自动同步已启用' : '等待首次确认 / 冲突处理' }}</span></div>
      <div class="sync-state"><div><span>当前已检查的云端 revision</span><strong>{{ remoteRevision === null ? '尚未读取' : remoteRevision }}</strong></div><div><span>云端更新时间</span><strong>{{ formatDate(remoteUpdatedAt) }}</strong></div></div>
      <div class="button-row"><button class="button button-secondary" :disabled="busy || syncState.autoPushInFlight" @click="inspectRemote">读取云端版本</button><button class="button button-primary" :disabled="busy || syncState.autoPushInFlight || remoteRevision === null || syncState.remoteChanged || syncState.externalChange || store.legacyUpdateAvailable || store.recoveryRequired" @click="pushLocal">手动推送本地</button><button v-if="syncState.remoteChanged && remoteRevision !== null && remoteRevision > 0" class="button button-danger-ghost" :disabled="busy || syncState.autoPushInFlight || syncState.externalChange || store.legacyUpdateAvailable || store.recoveryRequired" @click="overwriteRemoteWithLocal">用本机版本覆盖云端</button><button class="button button-danger-ghost" :disabled="busy || syncState.autoPushInFlight || remoteRevision === null || remoteRevision === 0" @click="pullRemote">用云端替换本地</button></div>
      <p class="muted">{{ syncState.message }}</p>
      <p v-if="syncState.externalChange" class="inline-warning">检测到其他标签页或旧版工作台的数据更新。当前页面已暂停保存，先导入最新共享快照再继续。</p>
      <p v-if="syncState.remoteChanged" class="inline-warning">云端 revision 已变化，之前读取的版本已失效。请重新读取并比较，系统不会自动覆盖。</p>
      <p class="small-note">连接状态：{{ syncState.connection }}；最近检查：{{ formatDate(syncState.lastCheckedAt) }}。Realtime 断开时使用 20 秒只读 revision 轮询，并以指数退避重连。</p>
      <p class="small-note">首次迁移到空云端仍需手动确认；本地与云端已建立一致基线后，日常保存会在约 850 毫秒后自动上传。自动上传前会先准备并校验媒体二进制，再以 revision compare-and-swap 提交工作区；网络暂时失败会按指数退避重试（最长 5 分钟）。发现其他设备新版本、冲突、跨标签页更新、未保存草稿或恢复保护时，自动推送会暂停，不会自动覆盖。</p>
      <p class="small-note">登录与数据隔离依赖 Supabase Auth、PostgreSQL RLS 和私有 Storage Bucket。Realtime 仅通知状态变化，不触发自动覆盖。</p>
    </section>

    <div v-if="notice" class="notice-panel" role="status">{{ notice }}</div>
    <div v-if="error" class="error-panel" role="alert">{{ error }}</div>
    <section class="panel panel-subtle"><h3>功能迁移状态</h3><p>新版已接管日常记录、记账、资源收藏、知识库、完整 ZIP 备份/恢复、带媒体准备与 revision CAS 的自动同步，以及本地附件安全回收和云端待清理队列写入。云端 Storage 对象不会后台自动删除；实际清理仍要求完整引用扫描、用户确认、双重扫描和删除后复核。旧版工作台暂时保留为兼容入口，真实浏览器与多设备验收尚未执行。</p><a :href="legacyHref">打开 V21.2.10 完整旧版工作台 ↗</a></section>
  </div>
</template>
