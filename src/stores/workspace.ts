import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { WorkspaceV5, DailyRecord, RecordDomain } from '../domain/workspace/types';
import { defaultWorkspace, LEGACY_STORAGE_KEY, normalizeWorkspace, workspaceFingerprint } from '../domain/workspace/workspace-normalizer.mjs';
import { normalizeRecordInput } from '../domain/records/record-utils.mjs';
import { applyRemoteSnapshot, bootstrapWorkspace, importJsonBackup, importLatestLegacySnapshot } from '../services/workspaceMigration';
import { getWorkspaceRow, mutateWorkspace, type WorkspaceRow } from '../infrastructure/db/workspaceRepository';

export interface RecordInput {
  title: string;
  date: string;
  minutes: number;
  domain: RecordDomain;
  category: string;
  content: string;
  next: string;
}

export interface RecordUndoEntry {
  id: string;
  label: string;
  record: DailyRecord;
  index: number;
  createdAt: number;
  expiresAt: number;
}

const RECORD_UNDO_KEY = 'zhixing-workspace-next.record-delete-undo.v1';
const RECORD_UNDO_WINDOW_MS = 10_000;
function createId(prefix: string): string {
  const token = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}-${token}`;
}

function persistUndoQueue(entries: RecordUndoEntry[]): void {
  try {
    if (!entries.length) sessionStorage.removeItem(RECORD_UNDO_KEY);
    else sessionStorage.setItem(RECORD_UNDO_KEY, JSON.stringify(entries.slice(-40)));
  } catch {
    // The undo action remains available in memory if sessionStorage is unavailable.
  }
}

export const useWorkspaceStore = defineStore('workspace', () => {
  const workspace = ref<WorkspaceV5>(defaultWorkspace());
  const initialized = ref(false);
  const loading = ref(false);
  const error = ref('');
  const recoveryRequired = ref(false);
  const legacyUpdateAvailable = ref(false);
  const source = ref('fresh');
  const lastUpdatedAt = ref('');
  const legacyMirrorError = ref('');
  const recordUndoItems = ref<RecordUndoEntry[]>([]);
  const undoTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const counts = computed(() => ({
    records: workspace.value.records.length,
    resources: workspace.value.resources.length,
    notes: workspace.value.notes.length,
    transactions: workspace.value.ledgerTransactions.length,
  }));

  function updateFromRow(row: WorkspaceRow) {
    workspace.value = row.state;
    source.value = row.source;
    lastUpdatedAt.value = row.updatedAt;
  }

  /** Keep the legacy V21.2.10 localStorage entry in sync so its compatibility UI
   * reads the latest workspace after a user switches between old and new modules.
   * IndexedDB remains the source of truth; a quota failure is surfaced but never
   * rolls back a transaction that has already committed safely to IndexedDB. */
  function mirrorLegacyWorkspace(state: WorkspaceV5) {
    try {
      localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(state));
      legacyMirrorError.value = '';
    } catch (cause) {
      legacyMirrorError.value = `新架构数据已安全保存到 IndexedDB，但旧版兼容入口未能同步（${(cause as Error).message || '浏览器存储空间不足'}）。请先导出备份，并避免在旧版继续编辑，直到存储空间恢复。`;
    }
  }

  function removeUndoEntry(id: string) {
    const timer = undoTimers.get(id);
    if (timer) clearTimeout(timer);
    undoTimers.delete(id);
    recordUndoItems.value = recordUndoItems.value.filter((entry) => entry.id !== id);
    persistUndoQueue(recordUndoItems.value);
  }

  function scheduleUndoExpiry(entry: RecordUndoEntry) {
    const previous = undoTimers.get(entry.id);
    if (previous) clearTimeout(previous);
    const delay = Math.max(0, entry.expiresAt - Date.now()) + 30;
    undoTimers.set(entry.id, setTimeout(() => removeUndoEntry(entry.id), delay));
  }

  function restoreRecordUndoQueue() {
    let parsed: unknown;
    try {
      const raw = sessionStorage.getItem(RECORD_UNDO_KEY);
      if (!raw) return;
      parsed = JSON.parse(raw);
    } catch {
      try { sessionStorage.removeItem(RECORD_UNDO_KEY); } catch { /* storage may be disabled */ }
      return;
    }
    if (!Array.isArray(parsed)) return;
    const now = Date.now();
    const existingIds = new Set(workspace.value.records.map((record) => record.id));
    const restored = parsed.filter((entry): entry is RecordUndoEntry =>
      Boolean(entry)
      && typeof entry.id === 'string'
      && entry.record && typeof entry.record.id === 'string'
      && Number.isInteger(entry.index) && entry.index >= 0
      && Number.isFinite(entry.expiresAt) && entry.expiresAt > now
      && !existingIds.has(entry.record.id),
    ).slice(-40);
    recordUndoItems.value = restored;
    persistUndoQueue(restored);
    restored.forEach(scheduleUndoExpiry);
  }

  async function loadSavedRow() {
    const row = await getWorkspaceRow();
    if (row) updateFromRow(row);
  }

  async function init() {
    if (initialized.value || loading.value) return;
    loading.value = true;
    error.value = '';
    try {
      const result = await bootstrapWorkspace();
      if (result.state) workspace.value = result.state;
      source.value = 'source' in result ? result.source : source.value;
      legacyUpdateAvailable.value = result.status === 'legacy-update-available';
      recoveryRequired.value = result.status === 'recovery-required';
      if (result.status === 'recovery-required') error.value = result.reason;
      await loadSavedRow();
      initialized.value = true;
      restoreRecordUndoQueue();
    } catch (cause) {
      error.value = (cause as Error).message || '工作区初始化失败。';
    } finally {
      loading.value = false;
    }
  }

  async function refreshFromLegacy() {
    loading.value = true;
    error.value = '';
    try {
      workspace.value = await importLatestLegacySnapshot();
      source.value = 'legacy-localStorage';
      legacyUpdateAvailable.value = false;
      recoveryRequired.value = false;
      await loadSavedRow();
      mirrorLegacyWorkspace(workspace.value);
      // A whole-workspace replacement invalidates pending record undo snapshots.
      recordUndoItems.value = [];
      undoTimers.forEach((timer) => clearTimeout(timer));
      undoTimers.clear();
      persistUndoQueue([]);
    } catch (cause) {
      error.value = (cause as Error).message;
      throw cause;
    } finally { loading.value = false; }
  }

  async function importJson(text: string) {
    loading.value = true;
    error.value = '';
    try {
      workspace.value = await importJsonBackup(text);
      source.value = 'json-import';
      legacyUpdateAvailable.value = false;
      recoveryRequired.value = false;
      await loadSavedRow();
      mirrorLegacyWorkspace(workspace.value);
      recordUndoItems.value = [];
      undoTimers.forEach((timer) => clearTimeout(timer));
      undoTimers.clear();
      persistUndoQueue([]);
    } catch (cause) {
      error.value = (cause as Error).message;
      throw cause;
    } finally { loading.value = false; }
  }

  async function applyRemote(state: unknown) {
    loading.value = true;
    error.value = '';
    try {
      workspace.value = await applyRemoteSnapshot(state);
      source.value = 'remote-pull';
      legacyUpdateAvailable.value = false;
      recoveryRequired.value = false;
      await loadSavedRow();
      mirrorLegacyWorkspace(workspace.value);
      recordUndoItems.value = [];
      undoTimers.forEach((timer) => clearTimeout(timer));
      undoTimers.clear();
      persistUndoQueue([]);
    } catch (cause) {
      error.value = (cause as Error).message;
      throw cause;
    } finally { loading.value = false; }
  }

  function assertLegacyMirrorMatches(expectedFingerprint: string) {
    // When localStorage mirroring has already failed (for example due to quota),
    // keep IndexedDB writes available. The persistent warning tells users not to
    // continue editing through the legacy UI until the mirror can be repaired.
    if (legacyMirrorError.value) return;
    let raw: string | null;
    try { raw = localStorage.getItem(LEGACY_STORAGE_KEY); }
    catch { return; } // IndexedDB is the source of truth when optional localStorage is unavailable.
    if (raw === null) return;
    try {
      const legacyCandidate = JSON.parse(raw) as unknown;
      const legacyState = normalizeWorkspace(legacyCandidate, { strict: true });
      if (workspaceFingerprint(legacyState) !== expectedFingerprint) {
        legacyUpdateAvailable.value = true;
        throw new Error('检测到完整旧版工作台或另一个标签页刚刚修改了数据。为防止新旧内容互相覆盖，本次保存已停止；请刷新后检查提示，并先导入需要保留的旧版更新。');
      }
    } catch (cause) {
      if (cause instanceof Error && cause.message.includes('检测到完整旧版工作台')) throw cause;
      legacyUpdateAvailable.value = true;
      throw new Error('旧版兼容数据当前无法安全校验，已阻止本次写入。请先在设置中检查旧版数据或从备份恢复。');
    }
  }

  async function commitMutation<T>(mutator: (draft: WorkspaceV5) => T): Promise<T> {
    if (!initialized.value) await init();
    if (!initialized.value) throw new Error(error.value || '工作区初始化失败。');
    if (legacyUpdateAvailable.value) {
      throw new Error('检测到尚未处理的旧版数据更新。请先前往设置导入或检查旧版快照，再继续编辑。');
    }
    const expectedFingerprint = workspaceFingerprint(workspace.value);
    const { row, result } = await mutateWorkspace((draft) => {
      assertLegacyMirrorMatches(expectedFingerprint);
      return mutator(draft);
    }, expectedFingerprint);
    updateFromRow(row);
    mirrorLegacyWorkspace(row.state);
    return result;
  }

  async function createRecord(input: RecordInput): Promise<DailyRecord> {
    const clean = normalizeRecordInput(input);
    const now = new Date().toISOString();
    const record: DailyRecord = {
      id: createId('record'),
      ...clean,
      createdAt: now,
    };
    await commitMutation((draft) => {
      if (draft.records.some((item) => item.id === record.id)) throw new Error('记录 ID 冲突，请重试。');
      draft.records.push(record);
    });
    return record;
  }

  async function updateRecord(id: string, input: RecordInput, expectedRecord?: DailyRecord): Promise<DailyRecord> {
    const clean = normalizeRecordInput(input);
    const updated = await commitMutation((draft) => {
      const index = draft.records.findIndex((item) => item.id === id);
      if (index < 0) throw new Error('这条记录已不存在，请刷新列表后重试。');
      const current = draft.records[index];
      if (expectedRecord && JSON.stringify(current) !== JSON.stringify(expectedRecord)) {
        throw new Error('这条记录在其他页面或设备上已发生变化。为避免覆盖，请关闭编辑窗口并重新打开最新记录。');
      }
      const nextRecord: DailyRecord = {
        ...current,
        ...clean,
        id: current.id,
        ...(current.createdAt ? { createdAt: current.createdAt } : {}),
        updatedAt: new Date().toISOString(),
      };
      draft.records[index] = nextRecord;
      return nextRecord;
    });
    return updated;
  }

  async function deleteRecord(id: string): Promise<RecordUndoEntry> {
    const removed = await commitMutation((draft) => {
      const index = draft.records.findIndex((item) => item.id === id);
      if (index < 0) throw new Error('这条记录已不存在。');
      const [record] = draft.records.splice(index, 1);
      return { record, index };
    });
    const now = Date.now();
    const entry: RecordUndoEntry = {
      id: createId('undo-record'),
      label: removed.record.title || '未命名记录',
      record: removed.record,
      index: removed.index,
      createdAt: now,
      expiresAt: now + RECORD_UNDO_WINDOW_MS,
    };
    recordUndoItems.value = [...recordUndoItems.value, entry].slice(-40);
    persistUndoQueue(recordUndoItems.value);
    scheduleUndoExpiry(entry);
    return entry;
  }

  async function undoDeleteRecord(id: string): Promise<boolean> {
    const entry = recordUndoItems.value.find((item) => item.id === id);
    if (!entry || entry.expiresAt <= Date.now()) {
      if (entry) removeUndoEntry(id);
      return false;
    }
    const restored = await commitMutation((draft) => {
      if (draft.records.some((record) => record.id === entry.record.id)) return false;
      const index = Math.min(entry.index, draft.records.length);
      draft.records.splice(index, 0, entry.record);
      return true;
    });
    removeUndoEntry(id);
    return restored;
  }

  return {
    workspace, initialized, loading, error, recoveryRequired, legacyUpdateAvailable,
    source, lastUpdatedAt, legacyMirrorError, counts, recordUndoItems,
    init, refreshFromLegacy, importJson, applyRemote,
    createRecord, updateRecord, deleteRecord, undoDeleteRecord,
  };
});
