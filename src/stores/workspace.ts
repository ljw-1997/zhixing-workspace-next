import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { WorkspaceV5, DailyRecord, ResourceItem, KnowledgeNote, RecordDomain, LedgerCategory, LedgerItem, LedgerPerson, LedgerTransaction, LedgerType } from '../domain/workspace/types';
import { defaultWorkspace, LEGACY_STORAGE_KEY, normalizeWorkspace, parseWorkspaceBackup, workspaceFingerprint } from '../domain/workspace/workspace-normalizer.mjs';
import { normalizeRecordInput } from '../domain/records/record-utils.mjs';
import { normalizeLedgerCategoryInput, normalizeLedgerItemInput, normalizeLedgerPersonName, normalizeLedgerTransactionInput } from '../domain/ledger/ledger-utils.mjs';
import { findDuplicateResource, normalizeResourceInput } from '../domain/resources/resource-utils.mjs';
import { collectKnowledgeMediaReferences, normalizeKnowledgeNoteInput } from '../domain/knowledge/knowledge-utils.mjs';
import { enqueueRemovedKnowledgeMediaReferences, scheduleLocalMediaReclamation, LOCAL_MEDIA_RECLAMATION_GRACE_MS } from '../services/mediaReclamationService';
import { normalizeProfileName } from '../domain/profile/profile-utils.mjs';
import { bootstrapWorkspace, importJsonBackup, importLatestLegacySnapshot } from '../services/workspaceMigration';
import { getWorkspaceRow, mutateWorkspace, replaceWorkspaceIfFingerprint, type WorkspaceRow } from '../infrastructure/db/workspaceRepository';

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

export interface ResourceInput {
  title: string;
  url: string;
  category?: string;
  tag?: string;
  desc?: string;
}

export interface ResourceUndoEntry {
  id: string;
  label: string;
  resource: ResourceItem;
  index: number;
  createdAt: number;
  expiresAt: number;
}

export interface KnowledgeNoteInput {
  title: string;
  category?: string;
  content: string;
}

export interface KnowledgeUndoEntry {
  id: string;
  label: string;
  note: KnowledgeNote;
  index: number;
  createdAt: number;
  expiresAt: number;
}

export interface LedgerTransactionInput {
  type: LedgerType;
  date: string;
  personId: string;
  amount: string | number;
  itemName: string;
  categoryId: string;
  note?: string;
}

function hasInvalidFingerprint(value: unknown): boolean {
  return typeof value !== 'string' || !value.trim();
}

const RECORD_UNDO_KEY = 'zhixing-workspace-next.record-delete-undo.v1';
const RESOURCE_UNDO_KEY = 'zhixing-workspace-next.resource-delete-undo.v1';
const KNOWLEDGE_UNDO_KEY = 'zhixing-workspace-next.knowledge-delete-undo.v1';
const RECORD_UNDO_WINDOW_MS = 10_000;
const RESOURCE_UNDO_WINDOW_MS = 10_000;
const KNOWLEDGE_UNDO_WINDOW_MS = 10_000;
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

function persistResourceUndoQueue(entries: ResourceUndoEntry[]): void {
  try {
    if (!entries.length) sessionStorage.removeItem(RESOURCE_UNDO_KEY);
    else sessionStorage.setItem(RESOURCE_UNDO_KEY, JSON.stringify(entries.slice(-40)));
  } catch {
    // The undo action remains available in memory if sessionStorage is unavailable.
  }
}

function persistKnowledgeUndoQueue(entries: KnowledgeUndoEntry[]): void {
  try {
    if (!entries.length) sessionStorage.removeItem(KNOWLEDGE_UNDO_KEY);
    else sessionStorage.setItem(KNOWLEDGE_UNDO_KEY, JSON.stringify(entries.slice(-40)));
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
  const resourceUndoItems = ref<ResourceUndoEntry[]>([]);
  const knowledgeUndoItems = ref<KnowledgeUndoEntry[]>([]);
  const undoTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const resourceUndoTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const knowledgeUndoTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const counts = computed(() => ({
    records: workspace.value.records.length,
    resources: workspace.value.resources.length,
    notes: workspace.value.notes.length,
    transactions: workspace.value.ledgerTransactions.length,
  }));

  function collectWorkspaceMediaReferences(state: WorkspaceV5): Set<string> {
    const references = new Set<string>();
    state.notes.forEach((note) => collectKnowledgeMediaReferences(note.content).forEach((reference) => references.add(reference)));
    return references;
  }

  function queueRemovedNoteMedia(content: string): void {
    const references = collectKnowledgeMediaReferences(content);
    if (!references.length) return;
    try {
      enqueueRemovedKnowledgeMediaReferences(references);
    } catch (cause) {
      console.warn('[ZhixingMedia] Could not persist cloud attachment cleanup intent; the object remains untouched.', cause);
    }
    scheduleLocalMediaReclamation(LOCAL_MEDIA_RECLAMATION_GRACE_MS + 250);
  }

  function reconcileRemovedWorkspaceMedia(previous: WorkspaceV5, next: WorkspaceV5): void {
    const retained = collectWorkspaceMediaReferences(next);
    const removed = [...collectWorkspaceMediaReferences(previous)].filter((reference) => !retained.has(reference));
    if (!removed.length) return;
    try {
      enqueueRemovedKnowledgeMediaReferences(removed);
    } catch (cause) {
      console.warn('[ZhixingMedia] Could not persist cloud attachment cleanup intent; the object remains untouched.', cause);
    }
    scheduleLocalMediaReclamation(LOCAL_MEDIA_RECLAMATION_GRACE_MS + 250);
  }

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

  function assertUndoFinalizationSafe() {
    if (loading.value || legacyUpdateAvailable.value || recoveryRequired.value) {
      throw new Error('当前存在数据操作、旧版更新或恢复保护，已保留撤销快照。请先完成数据核对后再永久删除。');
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

  function removeResourceUndoEntry(id: string) {
    const timer = resourceUndoTimers.get(id);
    if (timer) clearTimeout(timer);
    resourceUndoTimers.delete(id);
    resourceUndoItems.value = resourceUndoItems.value.filter((entry) => entry.id !== id);
    persistResourceUndoQueue(resourceUndoItems.value);
  }

  function scheduleResourceUndoExpiry(entry: ResourceUndoEntry) {
    const previous = resourceUndoTimers.get(entry.id);
    if (previous) clearTimeout(previous);
    const delay = Math.max(0, entry.expiresAt - Date.now()) + 30;
    resourceUndoTimers.set(entry.id, setTimeout(() => removeResourceUndoEntry(entry.id), delay));
  }

  function restoreResourceUndoQueue() {
    let parsed: unknown;
    try {
      const raw = sessionStorage.getItem(RESOURCE_UNDO_KEY);
      if (!raw) return;
      parsed = JSON.parse(raw);
    } catch {
      try { sessionStorage.removeItem(RESOURCE_UNDO_KEY); } catch { /* storage may be disabled */ }
      return;
    }
    if (!Array.isArray(parsed)) return;
    const now = Date.now();
    const existingIds = new Set(workspace.value.resources.map((resource) => resource.id));
    const restored = parsed.filter((entry): entry is ResourceUndoEntry =>
      Boolean(entry)
      && typeof entry.id === 'string'
      && entry.resource && typeof entry.resource.id === 'string'
      && typeof entry.resource.title === 'string'
      && typeof entry.resource.url === 'string'
      && Number.isInteger(entry.index) && entry.index >= 0
      && Number.isFinite(entry.expiresAt) && entry.expiresAt > now
      && !existingIds.has(entry.resource.id),
    ).slice(-40);
    resourceUndoItems.value = restored;
    persistResourceUndoQueue(restored);
    restored.forEach(scheduleResourceUndoExpiry);
  }

  function clearResourceUndoQueue() {
    resourceUndoItems.value = [];
    resourceUndoTimers.forEach((timer) => clearTimeout(timer));
    resourceUndoTimers.clear();
    persistResourceUndoQueue([]);
  }

  function removeKnowledgeUndoEntry(id: string) {
    const timer = knowledgeUndoTimers.get(id);
    if (timer) clearTimeout(timer);
    knowledgeUndoTimers.delete(id);
    knowledgeUndoItems.value = knowledgeUndoItems.value.filter((entry) => entry.id !== id);
    persistKnowledgeUndoQueue(knowledgeUndoItems.value);
  }

  function expireKnowledgeUndoEntry(id: string): void {
    const entry = knowledgeUndoItems.value.find((item) => item.id === id);
    if (!entry) return;
    if (entry.expiresAt > Date.now()) {
      scheduleKnowledgeUndoExpiry(entry);
      return;
    }
    removeKnowledgeUndoEntry(id);
    queueRemovedNoteMedia(entry.note.content);
  }

  function scheduleKnowledgeUndoExpiry(entry: KnowledgeUndoEntry) {
    const previous = knowledgeUndoTimers.get(entry.id);
    if (previous) clearTimeout(previous);
    const delay = Math.max(0, entry.expiresAt - Date.now()) + 30;
    knowledgeUndoTimers.set(entry.id, setTimeout(() => expireKnowledgeUndoEntry(entry.id), delay));
  }

  function restoreKnowledgeUndoQueue() {
    let parsed: unknown;
    try {
      const raw = sessionStorage.getItem(KNOWLEDGE_UNDO_KEY);
      if (!raw) return;
      parsed = JSON.parse(raw);
    } catch {
      try { sessionStorage.removeItem(KNOWLEDGE_UNDO_KEY); } catch { /* storage may be disabled */ }
      return;
    }
    if (!Array.isArray(parsed)) return;
    const now = Date.now();
    const existingIds = new Set(workspace.value.notes.map((note) => note.id));
    const validEntries = parsed.filter((entry): entry is KnowledgeUndoEntry =>
      Boolean(entry)
      && typeof entry.id === 'string'
      && entry.note && typeof entry.note.id === 'string'
      && typeof entry.note.title === 'string'
      && typeof entry.note.content === 'string'
      && Number.isInteger(entry.index) && entry.index >= 0
      && Number.isFinite(entry.expiresAt)
      && !existingIds.has(entry.note.id),
    );
    const expired = validEntries.filter((entry) => entry.expiresAt <= now);
    const restored = validEntries.filter((entry) => entry.expiresAt > now).slice(-40);
    knowledgeUndoItems.value = restored;
    persistKnowledgeUndoQueue(restored);
    restored.forEach(scheduleKnowledgeUndoExpiry);
    expired.forEach((entry) => queueRemovedNoteMedia(entry.note.content));
  }

  function clearKnowledgeUndoQueue() {
    const removedEntries = knowledgeUndoItems.value.slice();
    knowledgeUndoItems.value = [];
    knowledgeUndoTimers.forEach((timer) => clearTimeout(timer));
    knowledgeUndoTimers.clear();
    persistKnowledgeUndoQueue([]);
    removedEntries.forEach((entry) => queueRemovedNoteMedia(entry.note.content));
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
      restoreResourceUndoQueue();
      restoreKnowledgeUndoQueue();
      scheduleLocalMediaReclamation(0);
    } catch (cause) {
      error.value = (cause as Error).message || '工作区初始化失败。';
    } finally {
      loading.value = false;
    }
  }

  async function refreshFromLegacy() {
    const previousWorkspace = workspace.value;
    loading.value = true;
    error.value = '';
    try {
      workspace.value = await importLatestLegacySnapshot();
      source.value = 'legacy-localStorage';
      legacyUpdateAvailable.value = false;
      recoveryRequired.value = false;
      await loadSavedRow();
      mirrorLegacyWorkspace(workspace.value);
      reconcileRemovedWorkspaceMedia(previousWorkspace, workspace.value);
      // A whole-workspace replacement invalidates pending record undo snapshots.
      recordUndoItems.value = [];
      undoTimers.forEach((timer) => clearTimeout(timer));
      undoTimers.clear();
      persistUndoQueue([]);
      clearResourceUndoQueue();
      clearKnowledgeUndoQueue();
    } catch (cause) {
      error.value = (cause as Error).message;
      throw cause;
    } finally { loading.value = false; }
  }

  async function restoreJsonFromRecovery(text: string): Promise<void> {
    if (!initialized.value) await init();
    if (!initialized.value) throw new Error(error.value || '工作区初始化失败。');
    if (!recoveryRequired.value) throw new Error('当前工作区不处于数据恢复保护模式。');
    if (loading.value) throw new Error('工作区当前正在执行其他数据操作，请稍后重试。');

    loading.value = true;
    error.value = '';
    const previousWorkspace = workspace.value;
    try {
      const candidate = parseWorkspaceBackup(text) as WorkspaceV5;
      const baseline = await getWorkspaceRow();
      const row = await replaceWorkspaceIfFingerprint(
        candidate,
        'json-import',
        baseline?.fingerprint ?? null,
        '在恢复保护模式下导入 JSON 备份之前的自动 Recovery snapshot',
      );
      updateFromRow(row);
      legacyUpdateAvailable.value = false;
      recoveryRequired.value = false;
      mirrorLegacyWorkspace(row.state);
      reconcileRemovedWorkspaceMedia(previousWorkspace, row.state);
      recordUndoItems.value = [];
      undoTimers.forEach((timer) => clearTimeout(timer));
      undoTimers.clear();
      persistUndoQueue([]);
      clearResourceUndoQueue();
      clearKnowledgeUndoQueue();
    } catch (cause) {
      error.value = (cause as Error).message || '恢复模式下导入 JSON 失败。';
      throw cause;
    } finally {
      loading.value = false;
    }
  }

  async function resetDamagedWorkspace(originalExported: boolean): Promise<void> {
    if (!initialized.value) await init();
    if (!initialized.value) throw new Error(error.value || '工作区初始化失败。');
    if (!recoveryRequired.value) throw new Error('当前工作区不处于数据恢复保护模式。');
    if (!originalExported) throw new Error('请先下载原始本地数据，再初始化空工作区。');
    if (loading.value) throw new Error('工作区当前正在执行其他数据操作，请稍后重试。');

    const previousWorkspace = workspace.value;
    loading.value = true;
    error.value = '';
    try {
      const baseline = await getWorkspaceRow();
      const row = await replaceWorkspaceIfFingerprint(
        defaultWorkspace() as WorkspaceV5,
        'fresh',
        baseline?.fingerprint ?? null,
        '用户下载原始恢复数据后，明确放弃损坏工作区并初始化空工作区',
      );
      updateFromRow(row);
      legacyUpdateAvailable.value = false;
      recoveryRequired.value = false;
      mirrorLegacyWorkspace(row.state);
      reconcileRemovedWorkspaceMedia(previousWorkspace, row.state);
      recordUndoItems.value = [];
      undoTimers.forEach((timer) => clearTimeout(timer));
      undoTimers.clear();
      persistUndoQueue([]);
      clearResourceUndoQueue();
      clearKnowledgeUndoQueue();
    } catch (cause) {
      error.value = (cause as Error).message || '恢复模式下初始化空工作区失败。';
      throw cause;
    } finally {
      loading.value = false;
    }
  }

  async function resetWorkspace(expectedFingerprint: string): Promise<void> {
    if (!initialized.value) await init();
    const previousWorkspace = workspace.value;
    if (!initialized.value) throw new Error(error.value || '工作区初始化失败。');
    if (loading.value) throw new Error('工作区当前正在执行其他数据操作，请稍后重试。');
    if (legacyUpdateAvailable.value || recoveryRequired.value) {
      throw new Error('当前存在尚未处理的旧版更新或恢复保护。为避免丢失数据，已阻止重置。');
    }
    if (hasInvalidFingerprint(expectedFingerprint)) {
      throw new Error('重置缺少有效的本地工作区指纹。请重新读取后再确认。');
    }

    loading.value = true;
    error.value = '';
    try {
      const row = await replaceWorkspaceIfFingerprint(
        defaultWorkspace() as WorkspaceV5,
        'json-import',
        expectedFingerprint,
        '用户确认恢复初始数据之前的自动 Recovery snapshot',
        () => assertLegacyMirrorMatches(expectedFingerprint),
      );
      updateFromRow(row);
      legacyUpdateAvailable.value = false;
      recoveryRequired.value = false;
      mirrorLegacyWorkspace(row.state);
      reconcileRemovedWorkspaceMedia(previousWorkspace, row.state);
      // A whole-workspace reset invalidates every per-item Undo snapshot.
      recordUndoItems.value = [];
      undoTimers.forEach((timer) => clearTimeout(timer));
      undoTimers.clear();
      persistUndoQueue([]);
      clearResourceUndoQueue();
      clearKnowledgeUndoQueue();
    } catch (cause) {
      error.value = (cause as Error).message || '工作区重置失败。';
      throw cause;
    } finally {
      loading.value = false;
    }
  }

  async function importJson(text: string) {
    const previousWorkspace = workspace.value;
    loading.value = true;
    error.value = '';
    try {
      workspace.value = await importJsonBackup(text);
      source.value = 'json-import';
      legacyUpdateAvailable.value = false;
      recoveryRequired.value = false;
      await loadSavedRow();
      mirrorLegacyWorkspace(workspace.value);
      reconcileRemovedWorkspaceMedia(previousWorkspace, workspace.value);
      recordUndoItems.value = [];
      undoTimers.forEach((timer) => clearTimeout(timer));
      undoTimers.clear();
      persistUndoQueue([]);
      clearResourceUndoQueue();
      clearKnowledgeUndoQueue();
    } catch (cause) {
      error.value = (cause as Error).message;
      throw cause;
    } finally { loading.value = false; }
  }

  /**
   * Commit cloud-confirmed media URI rewrites without treating the operation as
   * a remote pull. The original IndexedDB media remains in place; the recovery
   * row preserves the pre-rewrite workspace and its local media references.
   */
  async function applyMediaReferenceRewrite(candidate: unknown, expectedFingerprint: string): Promise<WorkspaceV5> {
    if (!initialized.value) await init();
    const previousWorkspace = workspace.value;
    if (!initialized.value) throw new Error(error.value || '工作区初始化失败。');
    if (loading.value) throw new Error('工作区当前正在执行其他数据操作，请稍后重试。');
    if (legacyUpdateAvailable.value) {
      throw new Error('检测到另一个标签页或旧版工作台有尚未处理的更新。请先导入并检查最新快照，再替换媒体引用。');
    }
    if (hasInvalidFingerprint(expectedFingerprint)) {
      throw new Error('媒体引用替换缺少有效的本地工作区指纹。');
    }
    const normalized = normalizeWorkspace(candidate, { strict: true }) as WorkspaceV5;
    const current = await getWorkspaceRow();
    if (!current || current.fingerprint !== expectedFingerprint) {
      throw new Error('媒体上传期间本地工作区已发生变化。云端快照已保留，但本机新修改未被覆盖；请重新读取云端 revision 后再同步。');
    }
    loading.value = true;
    error.value = '';
    try {
      const row = await replaceWorkspaceIfFingerprint(
        normalized,
        current.source,
        expectedFingerprint,
        '云端确认媒体上传后替换本地引用之前的自动恢复快照',
        () => assertLegacyMirrorMatches(expectedFingerprint),
      );
      updateFromRow(row);
      mirrorLegacyWorkspace(row.state);
      reconcileRemovedWorkspaceMedia(previousWorkspace, row.state);
      return row.state;
    } catch (cause) {
      error.value = (cause as Error).message;
      throw cause;
    } finally { loading.value = false; }
  }

  async function applyRemote(state: unknown, expectedFingerprint?: string | null) {
    if (!initialized.value) await init();
    const previousWorkspace = workspace.value;
    if (!initialized.value) throw new Error(error.value || '工作区初始化失败。');
    if (loading.value) throw new Error('工作区当前正在执行其他数据操作，请稍后重试。');
    if (legacyUpdateAvailable.value) {
      throw new Error('检测到另一个标签页或旧版工作台有尚未处理的更新。请先导入并检查最新快照，再应用云端版本。');
    }
    const normalized = normalizeWorkspace(state, { strict: true }) as WorkspaceV5;
    const baseline = expectedFingerprint === undefined
      ? (await getWorkspaceRow())?.fingerprint ?? null
      : expectedFingerprint;
    loading.value = true;
    error.value = '';
    try {
      const row = await replaceWorkspaceIfFingerprint(
        normalized,
        'remote-pull',
        baseline,
        '应用云端工作区之前的自动恢复快照',
        baseline === null ? undefined : () => assertLegacyMirrorMatches(baseline),
      );
      updateFromRow(row);
      legacyUpdateAvailable.value = false;
      recoveryRequired.value = false;
      mirrorLegacyWorkspace(row.state);
      reconcileRemovedWorkspaceMedia(previousWorkspace, row.state);
      recordUndoItems.value = [];
      undoTimers.forEach((timer) => clearTimeout(timer));
      undoTimers.clear();
      persistUndoQueue([]);
      clearResourceUndoQueue();
      clearKnowledgeUndoQueue();
    } catch (cause) {
      error.value = (cause as Error).message;
      throw cause;
    } finally { loading.value = false; }
  }

  function markExternalWorkspaceUpdate(reason = '检测到另一个标签页或旧版工作台更新了共享工作区。为防止覆盖，本页已暂停编辑；请先导入并检查最新快照。') {
    legacyUpdateAvailable.value = true;
    error.value = reason;
  }

  async function restoreFromFullZip(candidate: unknown, expectedFingerprint: string | null): Promise<WorkspaceV5> {
    if (!initialized.value) await init();
    const previousWorkspace = workspace.value;
    if (!initialized.value) throw new Error(error.value || '工作区初始化失败。');
    if (loading.value) throw new Error('工作区当前正在执行其他数据操作，请稍后重试。');
    if (expectedFingerprint === null && !recoveryRequired.value) {
      throw new Error('仅在数据恢复保护模式下允许从无工作区快照状态执行 ZIP 恢复。');
    }
    if (legacyUpdateAvailable.value) {
      throw new Error('检测到旧版数据更新尚未处理。请先核对旧版快照，再执行完整 ZIP 恢复。');
    }
    const normalized = normalizeWorkspace(candidate, { strict: true }) as WorkspaceV5;
    loading.value = true;
    error.value = '';
    try {
      const row = await replaceWorkspaceIfFingerprint(
        normalized,
        'zip-import',
        expectedFingerprint,
        '导入完整 ZIP 媒体备份之前的自动恢复快照',
        expectedFingerprint === null || recoveryRequired.value ? undefined : () => assertLegacyMirrorMatches(expectedFingerprint),
      );
      updateFromRow(row);
      legacyUpdateAvailable.value = false;
      recoveryRequired.value = false;
      mirrorLegacyWorkspace(row.state);
      reconcileRemovedWorkspaceMedia(previousWorkspace, row.state);
      recordUndoItems.value = [];
      undoTimers.forEach((timer) => clearTimeout(timer));
      undoTimers.clear();
      persistUndoQueue([]);
      clearResourceUndoQueue();
      clearKnowledgeUndoQueue();
      return row.state;
    } catch (cause) {
      error.value = (cause as Error).message || '完整 ZIP 恢复失败。';
      throw cause;
    } finally {
      loading.value = false;
    }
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
    const previousWorkspace = workspace.value;
    const expectedFingerprint = workspaceFingerprint(workspace.value);
    const { row, result } = await mutateWorkspace((draft) => {
      assertLegacyMirrorMatches(expectedFingerprint);
      return mutator(draft);
    }, expectedFingerprint);
    updateFromRow(row);
    mirrorLegacyWorkspace(row.state);
    reconcileRemovedWorkspaceMedia(previousWorkspace, row.state);
    return result;
  }

  async function updateProfileName(inputName: string): Promise<void> {
    const profileName = normalizeProfileName(inputName);
    await commitMutation((draft) => {
      draft.profileName = profileName;
    });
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

  function finalizeRecordDeletion(id: string): boolean {
    assertUndoFinalizationSafe();
    const entry = recordUndoItems.value.find((item) => item.id === id);
    if (!entry) return false;
    if (entry.expiresAt <= Date.now()) {
      removeUndoEntry(id);
      return false;
    }
    if (workspace.value.records.some((record) => record.id === entry.record.id)) {
      removeUndoEntry(id);
      return false;
    }
    removeUndoEntry(id);
    return true;
  }

  async function createResource(input: ResourceInput): Promise<ResourceItem> {
    const clean = normalizeResourceInput(input);
    const now = new Date().toISOString();
    return commitMutation((draft) => {
      const duplicate = findDuplicateResource(draft.resources, clean.url);
      if (duplicate) throw new Error('这个链接已经收藏，请打开现有资源编辑，或使用不同的链接。');
      const resource: ResourceItem = {
        id: createId('resource'),
        ...clean,
        createdAt: now,
        custom: true,
      };
      draft.resources.push(resource);
      return resource;
    });
  }

  async function updateResource(
    id: string,
    input: ResourceInput,
    expectedResource?: ResourceItem,
  ): Promise<ResourceItem> {
    const clean = normalizeResourceInput(input);
    const now = new Date().toISOString();
    return commitMutation((draft) => {
      const index = draft.resources.findIndex((entry) => entry.id === id);
      if (index < 0) throw new Error('这条资源已不存在，请刷新列表后重试。');
      const current = draft.resources[index];
      if (expectedResource && JSON.stringify(current) !== JSON.stringify(expectedResource)) {
        throw new Error('这条资源已在其他页面或标签页中发生变化。为避免覆盖，请重新打开最新资源再编辑。');
      }
      const duplicate = findDuplicateResource(draft.resources, clean.url, id);
      if (duplicate) throw new Error('另一条收藏已使用这个链接，请合并或更换链接。');
      const updated: ResourceItem = {
        ...current,
        ...clean,
        id: current.id,
        ...(current.createdAt ? { createdAt: current.createdAt } : { createdAt: now }),
        updatedAt: now,
      };
      draft.resources[index] = updated;
      return updated;
    });
  }

  async function deleteResource(id: string): Promise<ResourceUndoEntry> {
    const removed = await commitMutation((draft) => {
      const index = draft.resources.findIndex((entry) => entry.id === id);
      if (index < 0) throw new Error('这条资源已不存在。');
      const [resource] = draft.resources.splice(index, 1);
      return { resource, index };
    });
    const now = Date.now();
    const entry: ResourceUndoEntry = {
      id: createId('undo-resource'),
      label: removed.resource.title || '未命名资源',
      resource: removed.resource,
      index: removed.index,
      createdAt: now,
      expiresAt: now + RESOURCE_UNDO_WINDOW_MS,
    };
    resourceUndoItems.value = [...resourceUndoItems.value, entry].slice(-40);
    persistResourceUndoQueue(resourceUndoItems.value);
    scheduleResourceUndoExpiry(entry);
    return entry;
  }

  async function undoDeleteResource(id: string): Promise<boolean> {
    const entry = resourceUndoItems.value.find((item) => item.id === id);
    if (!entry || entry.expiresAt <= Date.now()) {
      if (entry) removeResourceUndoEntry(id);
      return false;
    }
    const restored = await commitMutation((draft) => {
      if (draft.resources.some((resource) => resource.id === entry.resource.id)) return false;
      const duplicate = findDuplicateResource(draft.resources, entry.resource.url);
      if (duplicate) {
        throw new Error('这条资源的链接已被重新收藏，撤销后会产生重复记录。请先检查现有收藏。');
      }
      const index = Math.min(entry.index, draft.resources.length);
      draft.resources.splice(index, 0, entry.resource);
      return true;
    });
    removeResourceUndoEntry(id);
    return restored;
  }

  function finalizeResourceDeletion(id: string): boolean {
    assertUndoFinalizationSafe();
    const entry = resourceUndoItems.value.find((item) => item.id === id);
    if (!entry) return false;
    if (entry.expiresAt <= Date.now()) {
      removeResourceUndoEntry(id);
      return false;
    }
    if (workspace.value.resources.some((resource) => resource.id === entry.resource.id)) {
      removeResourceUndoEntry(id);
      return false;
    }
    removeResourceUndoEntry(id);
    return true;
  }

  async function createKnowledgeNote(input: KnowledgeNoteInput): Promise<KnowledgeNote> {
    const clean = normalizeKnowledgeNoteInput(input);
    const now = new Date().toISOString();
    return commitMutation((draft) => {
      const note: KnowledgeNote = {
        id: createId('knowledge-note'),
        ...clean,
        createdAt: now,
        custom: true,
      };
      draft.notes.unshift(note);
      return note;
    });
  }

  async function updateKnowledgeNote(
    id: string,
    input: KnowledgeNoteInput,
    expectedNote?: KnowledgeNote,
  ): Promise<KnowledgeNote> {
    const clean = normalizeKnowledgeNoteInput(input);
    const now = new Date().toISOString();
    return commitMutation((draft) => {
      const index = draft.notes.findIndex((entry) => entry.id === id);
      if (index < 0) throw new Error('这张知识卡片已不存在，请刷新列表后重试。');
      const current = draft.notes[index];
      if (expectedNote && JSON.stringify(current) !== JSON.stringify(expectedNote)) {
        throw new Error('这张知识卡片已在其他页面或标签页中发生变化。为避免覆盖，请重新打开最新卡片再编辑。');
      }
      const updated: KnowledgeNote = {
        ...current,
        ...clean,
        id: current.id,
        ...(current.createdAt ? { createdAt: current.createdAt } : { createdAt: now }),
        updatedAt: now,
      };
      draft.notes[index] = updated;
      return updated;
    });
  }

  async function deleteKnowledgeNote(id: string): Promise<KnowledgeUndoEntry> {
    const removed = await commitMutation((draft) => {
      const index = draft.notes.findIndex((entry) => entry.id === id);
      if (index < 0) throw new Error('这张知识卡片已不存在。');
      const [note] = draft.notes.splice(index, 1);
      return { note, index };
    });
    const now = Date.now();
    const entry: KnowledgeUndoEntry = {
      id: createId('undo-knowledge'),
      label: removed.note.title || '未命名知识卡片',
      note: removed.note,
      index: removed.index,
      createdAt: now,
      expiresAt: now + KNOWLEDGE_UNDO_WINDOW_MS,
    };
    knowledgeUndoItems.value = [...knowledgeUndoItems.value, entry].slice(-40);
    persistKnowledgeUndoQueue(knowledgeUndoItems.value);
    scheduleKnowledgeUndoExpiry(entry);
    return entry;
  }

  async function undoDeleteKnowledgeNote(id: string): Promise<boolean> {
    const entry = knowledgeUndoItems.value.find((item) => item.id === id);
    if (!entry || entry.expiresAt <= Date.now()) {
      if (entry) removeKnowledgeUndoEntry(id);
      return false;
    }
    const restored = await commitMutation((draft) => {
      if (draft.notes.some((note) => note.id === entry.note.id)) return false;
      const index = Math.min(entry.index, draft.notes.length);
      draft.notes.splice(index, 0, entry.note);
      return true;
    });
    removeKnowledgeUndoEntry(id);
    return restored;
  }

  function finalizeKnowledgeNoteDeletion(id: string): boolean {
    assertUndoFinalizationSafe();
    const entry = knowledgeUndoItems.value.find((item) => item.id === id);
    if (!entry) return false;
    if (entry.expiresAt <= Date.now()) {
      expireKnowledgeUndoEntry(id);
      return false;
    }
    if (workspace.value.notes.some((note) => note.id === entry.note.id)) {
      removeKnowledgeUndoEntry(id);
      return false;
    }
    removeKnowledgeUndoEntry(id);
    queueRemovedNoteMedia(entry.note.content);
    return true;
  }

  async function createLedgerTransaction(input: LedgerTransactionInput): Promise<LedgerTransaction> {
    const clean = normalizeLedgerTransactionInput(input);
    const now = new Date().toISOString();
    const transaction = await commitMutation((draft) => {
      const person = draft.ledgerPeople.find((entry) => entry.id === clean.personId);
      if (!person) throw new Error('所选记账人已不存在，请刷新后重新选择。');
      const category = draft.ledgerCategories.find((entry) => entry.id === clean.categoryId);
      if (!category || category.type !== clean.type) throw new Error('请选择与收支类型相符的类别。');
      let catalogItem = clean.itemName.length <= 100
        ? draft.ledgerItems.find((entry) => entry.type === clean.type
          && entry.categoryId === category.id
          && entry.name.trim().toLocaleLowerCase() === clean.itemName.toLocaleLowerCase())
        : undefined;
      if (!catalogItem && clean.itemName.length <= 100) {
        catalogItem = {
          id: createId('ledger-item'), name: clean.itemName, type: clean.type,
          categoryId: category.id, categoryName: category.name, createdAt: now,
        };
        draft.ledgerItems.push(catalogItem);
      }
      const next: LedgerTransaction = {
        id: createId('ledger-tx'), date: clean.date, type: clean.type, amountCents: clean.amountCents,
        personId: person.id, personName: person.name,
        itemId: catalogItem?.id || '', itemName: clean.itemName,
        categoryId: category.id, categoryName: category.name, note: clean.note,
        createdAt: now, updatedAt: now,
      };
      draft.ledgerTransactions.push(next);
      return next;
    });
    return transaction;
  }

  async function updateLedgerTransaction(
    id: string,
    input: LedgerTransactionInput,
    expectedTransaction?: LedgerTransaction,
  ): Promise<LedgerTransaction> {
    const clean = normalizeLedgerTransactionInput(input);
    const now = new Date().toISOString();
    return commitMutation((draft) => {
      const index = draft.ledgerTransactions.findIndex((entry) => entry.id === id);
      if (index < 0) throw new Error('这笔交易已不存在，请刷新列表后重试。');
      const current = draft.ledgerTransactions[index];
      if (expectedTransaction && JSON.stringify(current) !== JSON.stringify(expectedTransaction)) {
        throw new Error('这笔交易已在其他页面或标签页中发生变化。为避免覆盖，请重新打开最新交易再编辑。');
      }
      const person = draft.ledgerPeople.find((entry) => entry.id === clean.personId);
      if (!person) throw new Error('所选记账人已不存在，请刷新后重新选择。');
      const category = draft.ledgerCategories.find((entry) => entry.id === clean.categoryId);
      if (!category || category.type !== clean.type) throw new Error('请选择与收支类型相符的类别。');
      let catalogItem = clean.itemName.length <= 100
        ? draft.ledgerItems.find((entry) => entry.type === clean.type
          && entry.categoryId === category.id
          && entry.name.trim().toLocaleLowerCase() === clean.itemName.toLocaleLowerCase())
        : undefined;
      if (!catalogItem && clean.itemName.length <= 100) {
        catalogItem = {
          id: createId('ledger-item'), name: clean.itemName, type: clean.type,
          categoryId: category.id, categoryName: category.name, createdAt: now,
        };
        draft.ledgerItems.push(catalogItem);
      }
      const next: LedgerTransaction = {
        id: current.id, date: clean.date, type: clean.type, amountCents: clean.amountCents,
        personId: person.id, personName: person.name,
        itemId: catalogItem?.id || '', itemName: clean.itemName,
        categoryId: category.id, categoryName: category.name, note: clean.note,
        ...(current.createdAt ? { createdAt: current.createdAt } : { createdAt: now }),
        updatedAt: now,
      };
      draft.ledgerTransactions[index] = next;
      return next;
    });
  }

  async function deleteLedgerTransaction(id: string): Promise<void> {
    await commitMutation((draft) => {
      const index = draft.ledgerTransactions.findIndex((entry) => entry.id === id);
      if (index < 0) throw new Error('这笔交易已不存在。');
      draft.ledgerTransactions.splice(index, 1);
    });
  }

  async function saveLedgerPerson(id: string | null, inputName: string): Promise<LedgerPerson> {
    const name = normalizeLedgerPersonName(inputName);
    const now = new Date().toISOString();
    return commitMutation((draft) => {
      const duplicate = draft.ledgerPeople.find((entry) => entry.id !== id
        && entry.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase());
      if (duplicate) throw new Error('该记账人已存在。');
      if (id) {
        const current = draft.ledgerPeople.find((entry) => entry.id === id);
        if (!current) throw new Error('这位记账人已不存在。');
        const next = { ...current, name };
        const index = draft.ledgerPeople.findIndex((entry) => entry.id === id);
        draft.ledgerPeople[index] = next;
        // Ledger transactions intentionally retain personName as a historical snapshot.
        return next;
      }
      const next: LedgerPerson = { id: createId('ledger-person'), name, createdAt: now };
      draft.ledgerPeople.push(next);
      return next;
    });
  }

  async function deleteLedgerPerson(id: string): Promise<void> {
    await commitMutation((draft) => {
      const person = draft.ledgerPeople.find((entry) => entry.id === id);
      if (!person) throw new Error('这位记账人已不存在。');
      if (draft.ledgerTransactions.some((entry) => entry.personId === id)) {
        throw new Error('该记账人已有历史记录，不能删除；可编辑名称或保留其历史归属。');
      }
      draft.ledgerPeople = draft.ledgerPeople.filter((entry) => entry.id !== id);
    });
  }

  async function saveLedgerItem(
    id: string | null,
    input: { name: string; type: LedgerType; categoryId: string },
  ): Promise<LedgerItem> {
    const clean = normalizeLedgerItemInput(input);
    const now = new Date().toISOString();
    return commitMutation((draft) => {
      const category = draft.ledgerCategories.find((entry) => entry.id === clean.categoryId);
      if (!category || category.type !== clean.type) throw new Error('请选择与事项收支类型相符的默认类别。');
      const duplicate = draft.ledgerItems.find((entry) => entry.id !== id
        && entry.type === clean.type
        && entry.name.trim().toLocaleLowerCase() === clean.name.toLocaleLowerCase());
      if (duplicate) throw new Error('相同收支类型下已存在同名事项。');
      if (id) {
        const current = draft.ledgerItems.find((entry) => entry.id === id);
        if (!current) throw new Error('该记账事项已不存在。');
        const next = { ...current, ...clean, categoryName: category.name };
        const index = draft.ledgerItems.findIndex((entry) => entry.id === id);
        draft.ledgerItems[index] = next;
        return next;
      }
      const next: LedgerItem = {
        id: createId('ledger-item'), ...clean, categoryName: category.name, createdAt: now,
      };
      draft.ledgerItems.push(next);
      return next;
    });
  }

  async function deleteLedgerItem(id: string): Promise<void> {
    await commitMutation((draft) => {
      if (!draft.ledgerItems.some((entry) => entry.id === id)) throw new Error('该记账事项已不存在。');
      // The template is optional; transactions preserve itemName/itemId snapshots independently.
      draft.ledgerItems = draft.ledgerItems.filter((entry) => entry.id !== id);
    });
  }

  async function saveLedgerCategory(
    id: string | null,
    input: { name: string; type: LedgerType; color: string },
  ): Promise<LedgerCategory> {
    const clean = normalizeLedgerCategoryInput(input);
    const now = new Date().toISOString();
    return commitMutation((draft) => {
      const duplicate = draft.ledgerCategories.find((entry) => entry.id !== id
        && entry.type === clean.type
        && entry.name.trim().toLocaleLowerCase() === clean.name.toLocaleLowerCase());
      if (duplicate) throw new Error('该收支类别已存在。');
      if (id) {
        const current = draft.ledgerCategories.find((entry) => entry.id === id);
        if (!current) throw new Error('该收支类别已不存在。');
        if (current.builtin) throw new Error('默认类别不能编辑。');
        if (current.type !== clean.type && (
          draft.ledgerTransactions.some((entry) => entry.categoryId === id)
          || draft.ledgerItems.some((entry) => entry.categoryId === id)
        )) throw new Error('该类别已有事项或历史记账，不能更改收支类型。');
        const next = { ...current, ...clean };
        const index = draft.ledgerCategories.findIndex((entry) => entry.id === id);
        draft.ledgerCategories[index] = next;
        return next;
      }
      const next: LedgerCategory = { id: createId('ledger-category'), ...clean };
      draft.ledgerCategories.push(next);
      return next;
    });
  }

  async function deleteLedgerCategory(id: string): Promise<void> {
    await commitMutation((draft) => {
      const category = draft.ledgerCategories.find((entry) => entry.id === id);
      if (!category) throw new Error('该收支类别已不存在。');
      if (category.builtin) throw new Error('默认类别不能删除。');
      if (draft.ledgerTransactions.some((entry) => entry.categoryId === id)
        || draft.ledgerItems.some((entry) => entry.categoryId === id)) {
        throw new Error('该类别仍被历史记账记录或事项模板使用，不能删除。');
      }
      draft.ledgerCategories = draft.ledgerCategories.filter((entry) => entry.id !== id);
    });
  }


  return {
    workspace, initialized, loading, error, recoveryRequired, legacyUpdateAvailable,
    source, lastUpdatedAt, legacyMirrorError, counts, recordUndoItems, resourceUndoItems, knowledgeUndoItems,
    init, refreshFromLegacy, importJson, restoreJsonFromRecovery, resetWorkspace, resetDamagedWorkspace, applyRemote, applyMediaReferenceRewrite, markExternalWorkspaceUpdate, restoreFromFullZip, updateProfileName,
    createRecord, updateRecord, deleteRecord, undoDeleteRecord, finalizeRecordDeletion,
    createResource, updateResource, deleteResource, undoDeleteResource, finalizeResourceDeletion,
    createKnowledgeNote, updateKnowledgeNote, deleteKnowledgeNote, undoDeleteKnowledgeNote, finalizeKnowledgeNoteDeletion,
    createLedgerTransaction, updateLedgerTransaction, deleteLedgerTransaction,
    saveLedgerPerson, deleteLedgerPerson, saveLedgerItem, deleteLedgerItem,
    saveLedgerCategory, deleteLedgerCategory,
  };
});
