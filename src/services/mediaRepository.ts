import {
  collectKnowledgeMediaReferences,
  isKnowledgeMediaReference,
} from '../domain/knowledge/knowledge-utils.mjs';
import { summarizeMediaInventory } from '../domain/media/media-utils.mjs';
import { LEGACY_STORAGE_KEY } from '../domain/workspace/workspace-normalizer.mjs';
import { getWorkspaceRow, listRecoverySnapshots } from '../infrastructure/db/workspaceRepository';
import { getLocalMediaStore } from '../infrastructure/media/legacyMediaStore';

const LOCAL_LEASE_PREFIX = 'embedded-lab-media-lease-v1:';
const KNOWLEDGE_UNDO_KEY = 'zhixing-workspace-next.knowledge-delete-undo.v1';
const LEGACY_UNDO_KEY = 'embedded-lab-delete-undo-v2';
const OLDER_LEGACY_UNDO_KEY = 'embedded-lab-delete-undo-v1';

export interface MediaInventoryEntry {
  reference: string;
  name: string;
  type: string;
  size: number;
  createdAt: number;
  lastReferencedAt: number;
  referenceCount: number;
  referenced: boolean;
  reviewAsUnused: boolean;
}

export interface MediaInventoryReport {
  scannedAt: string;
  scanComplete: boolean;
  issues: string[];
  totalItems: number;
  totalBytes: number;
  referencedItems: number;
  unreferencedItems: number;
  cloudReferenceCount: number;
  missingLocalReferences: string[];
  entries: MediaInventoryEntry[];
  storageEstimate: { usage?: number; quota?: number } | null;
}

function addReference(reference: unknown, target: string[], issues: string[], source: string): void {
  if (typeof reference !== 'string' || !isKnowledgeMediaReference(reference)) {
    issues.push(`${source} 包含无法识别的媒体引用，未将相关附件判定为未引用。`);
    return;
  }
  target.push(reference);
}

function addNoteContents(notes: unknown, target: string[], issues: string[], source: string): void {
  if (!Array.isArray(notes)) {
    issues.push(`${source} 的笔记列表格式异常，未将附件判定为未引用。`);
    return;
  }
  for (const note of notes) {
    if (!note || typeof note !== 'object' || typeof note.content !== 'string') {
      issues.push(`${source} 中存在无法读取的笔记内容，未将附件判定为未引用。`);
      continue;
    }
    collectKnowledgeMediaReferences(note.content).forEach((reference) => target.push(reference));
  }
}

function addReferencesFromNestedValue(value: unknown, target: string[], issues: string[], source: string, depth = 0): void {
  if (depth > 20) {
    issues.push(`${source} 的撤销数据嵌套层级过深，未将附件判定为未引用。`);
    return;
  }
  if (typeof value === 'string') {
    collectKnowledgeMediaReferences(value).forEach((reference) => target.push(reference));
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => addReferencesFromNestedValue(item, target, issues, source, depth + 1));
    return;
  }
  if (value && typeof value === 'object') {
    Object.values(value as Record<string, unknown>).forEach((item) => addReferencesFromNestedValue(item, target, issues, source, depth + 1));
  }
}

function readJsonStorage(storage: Storage, key: string, issues: string[]): unknown | null {
  let raw: string | null;
  try { raw = storage.getItem(key); }
  catch {
    issues.push(`无法读取浏览器存储键 ${key}，媒体引用扫描不完整。`);
    return null;
  }
  if (raw === null) return null;
  try { return JSON.parse(raw) as unknown; }
  catch {
    issues.push(`浏览器存储键 ${key} 不是有效 JSON，媒体引用扫描不完整。`);
    return null;
  }
}

function collectStorageReferences(localReferences: string[], issues: string[]): void {
  const legacy = readJsonStorage(window.localStorage, LEGACY_STORAGE_KEY, issues);
  if (legacy !== null) {
    if (!legacy || typeof legacy !== 'object' || Array.isArray(legacy)) {
      issues.push('旧版工作区结构异常，媒体引用扫描不完整。');
    } else {
      addNoteContents((legacy as { notes?: unknown }).notes, localReferences, issues, '旧版工作区');
    }
  }

  const knowledgeUndo = readJsonStorage(window.sessionStorage, KNOWLEDGE_UNDO_KEY, issues);
  if (knowledgeUndo !== null) {
    if (!Array.isArray(knowledgeUndo)) issues.push('新版知识库撤销队列格式异常，媒体引用扫描不完整。');
    else knowledgeUndo.forEach((entry) => {
      const note = (entry as { note?: { content?: unknown } } | null)?.note;
      if (typeof note?.content === 'string') collectKnowledgeMediaReferences(note.content).forEach((reference) => localReferences.push(reference));
      else if (note) issues.push('新版知识库撤销队列存在无法读取的笔记，媒体引用扫描不完整。');
    });
  }

  const legacyUndo = readJsonStorage(window.sessionStorage, LEGACY_UNDO_KEY, issues);
  if (legacyUndo !== null) {
    if (!Array.isArray(legacyUndo)) issues.push('旧版撤销队列格式异常，媒体引用扫描不完整。');
    else legacyUndo.forEach((entry) => {
      if (!entry || typeof entry !== 'object') return;
      const item = entry as { mediaCandidates?: unknown; patch?: unknown };
      if (Array.isArray(item.mediaCandidates) && item.mediaCandidates.length) {
        item.mediaCandidates.forEach((reference) => addReference(reference, localReferences, issues, '旧版撤销队列'));
      } else if (item.patch) addReferencesFromNestedValue(item.patch, localReferences, issues, '旧版撤销队列');
    });
  }

  const olderUndo = readJsonStorage(window.sessionStorage, OLDER_LEGACY_UNDO_KEY, issues);
  if (olderUndo !== null) {
    const snapshot = (olderUndo as { snapshot?: unknown } | null)?.snapshot;
    if (typeof snapshot !== 'string') issues.push('旧版历史撤销快照无法读取，媒体引用扫描不完整。');
    else {
      try {
        const parsed = JSON.parse(snapshot) as { notes?: unknown };
        addNoteContents(parsed.notes, localReferences, issues, '旧版历史撤销快照');
      } catch { issues.push('旧版历史撤销快照不是有效 JSON，媒体引用扫描不完整。'); }
    }
  }

  const now = Date.now();
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key?.startsWith(LOCAL_LEASE_PREFIX)) continue;
      const lease = readJsonStorage(window.localStorage, key, issues) as { expiresAt?: unknown; references?: unknown } | null;
      if (!lease) continue;
      if (!Number.isFinite(Number(lease.expiresAt))) {
        issues.push(`媒体租约 ${key} 无有效过期时间，媒体引用扫描不完整。`);
        continue;
      }
      if (Number(lease.expiresAt) <= now) continue;
      if (!Array.isArray(lease.references)) {
        issues.push(`媒体租约 ${key} 的引用列表无效，媒体引用扫描不完整。`);
        continue;
      }
      lease.references.forEach((reference) => addReference(reference, localReferences, issues, `媒体租约 ${key}`));
    }
  } catch {
    issues.push('无法完整枚举浏览器媒体租约，媒体引用扫描不完整。');
  }
}

/**
 * Read-only inventory of the shared V21.2.10/Vue local media database.
 * It includes the active V5 workspace, legacy localStorage mirror, both apps'
 * undo queues and live cross-tab media leases. This function never deletes
 * files or mutates workspace content.
 */
export async function inspectMediaRepository(): Promise<MediaInventoryReport> {
  const issues: string[] = [];
  const references: string[] = [];
  const cloudReferences: string[] = [];

  try {
    const row = await getWorkspaceRow();
    if (row) addNoteContents(row.state.notes, references, issues, '当前工作区');
  } catch {
    issues.push('无法读取当前 IndexedDB 工作区，媒体引用扫描不完整。');
  }

  try {
    const snapshots = await listRecoverySnapshots();
    snapshots.forEach((snapshot, index) => {
      try {
        const state = JSON.parse(snapshot.raw) as { notes?: unknown };
        addNoteContents(state.notes, references, issues, `本地恢复快照 ${index + 1}`);
      } catch {
        issues.push(`本地恢复快照 ${snapshot.id} 不是有效 JSON，媒体引用扫描不完整。`);
      }
    });
  } catch {
    issues.push('无法读取 Dexie 恢复快照，媒体引用扫描不完整。');
  }

  try { collectStorageReferences(references, issues); }
  catch { issues.push('读取媒体引用相关浏览器存储时发生异常，媒体引用扫描不完整。'); }

  const localReferences = references.filter((reference) => reference.startsWith('indexeddb-media://'));
  references.filter((reference) => reference.startsWith('supabase-storage://')).forEach((reference) => cloudReferences.push(reference));

  let records: Awaited<ReturnType<ReturnType<typeof getLocalMediaStore>['list']>> = [];
  let storageEstimate: MediaInventoryReport['storageEstimate'] = null;
  try {
    const mediaStore = getLocalMediaStore();
    records = await mediaStore.list();
    try {
      const estimate = await mediaStore.estimate();
      storageEstimate = estimate ? { usage: estimate.usage, quota: estimate.quota } : null;
    } catch { /* Quota estimation is optional and does not affect reference completeness. */ }
  } catch (cause) {
    issues.push(`无法读取本地媒体库：${(cause as Error)?.message || '未知错误'}`);
  }

  const scanComplete = issues.length === 0;
  const summary = summarizeMediaInventory({ records, localReferences, cloudReferences, scanComplete });
  return {
    scannedAt: new Date().toISOString(),
    issues: [...new Set(issues)],
    ...summary,
    storageEstimate,
  };
}
