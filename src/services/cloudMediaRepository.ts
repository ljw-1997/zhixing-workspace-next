import {
  collectKnowledgeMediaReferences,
  isKnowledgeMediaReference,
} from '../domain/knowledge/knowledge-utils.mjs';
import {
  CLOUD_MEDIA_PAGE_SIZE,
  MAX_CLOUD_MEDIA_FOLDER_DEPTH,
  MAX_CLOUD_MEDIA_SCAN_OBJECTS,
  MAX_CLOUD_MEDIA_SCAN_ENTRIES,
  buildOwnedStoragePath,
  collectRichMediaReferenceCandidates,
  normalizeOwnedStoragePath,
  summarizeCloudMediaInventory,
} from '../domain/media/cloud-media-utils.mjs';
import { LEGACY_STORAGE_KEY } from '../domain/workspace/workspace-normalizer.mjs';
import { readMediaReconciliationQueue } from '../domain/media/media-reconciliation-queue.mjs';
import { parsePrivateMediaReference } from '../domain/media/private-media-utils.mjs';
import { getWorkspaceRow, listRecoverySnapshots } from '../infrastructure/db/workspaceRepository';
import { getSupabaseClient } from '../infrastructure/supabase/client';
import { fetchRemoteWorkspace } from './supabaseWorkspaceService';

const BUCKET = 'knowledge-media';
const LOCAL_LEASE_PREFIX = 'embedded-lab-media-lease-v1:';
const KNOWLEDGE_UNDO_KEY = 'zhixing-workspace-next.knowledge-delete-undo.v1';
const LEGACY_UNDO_KEY = 'embedded-lab-delete-undo-v2';
const OLDER_LEGACY_UNDO_KEY = 'embedded-lab-delete-undo-v1';
const PENDING_STORAGE_GC_PREFIX = 'embedded-learning-pending-storage-gc-v1:';
const CLOUD_REFERENCE = /^supabase-storage:\/\/knowledge-media\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/([a-z0-9][a-z0-9._-]{0,159})$/i;

export interface CloudMediaInventoryEntry {
  path: string;
  name: string;
  size: number;
  contentType: string;
  createdAt: string;
  updatedAt: string;
  referenceCount: number;
  referenced: boolean;
  reviewAsUnused: boolean;
  pendingCleanup: boolean;
  pendingReconciliation: boolean;
}

export interface CloudMediaInventoryReport {
  scannedAt: string;
  scanComplete: boolean;
  issues: string[];
  ownerId: string;
  localUpdatedAt: string;
  remoteRevision: number | null;
  remoteUpdatedAt: string;
  totalObjects: number;
  totalBytes: number;
  referencedObjects: number;
  referencedBytes: number;
  reviewAsUnusedObjects: number;
  reviewAsUnusedBytes: number;
  pendingCleanupObjects: number;
  pendingReconciliationEntries: number | null;
  pendingReconciliationPresentObjects: number | null;
  pendingReconciliationMissingObjects: number | null;
  entries: CloudMediaInventoryEntry[];
}

interface ListedStorageObject {
  ownerId: string;
  path: string;
  name: string;
  size: number;
  contentType: string;
  createdAt: string;
  updatedAt: string;
}

interface StorageTraversalBudget {
  entries: number;
}

function addIssue(issues: string[], message: string): void {
  if (!issues.includes(message)) issues.push(message);
}

function addCloudReference(
  value: unknown,
  ownerId: string,
  referenceCounts: Map<string, number>,
  issues: string[],
  source: string,
): void {
  if (typeof value !== 'string') {
    addIssue(issues, `${source} 中存在无法识别的媒体引用；为避免误判，云端未引用对象不会标为待复核。`);
    return;
  }
  // Local IndexedDB references and legacy data URLs do not point at this
  // account's Storage objects; ignore them without downgrading cloud completeness.
  if (/^(?:indexeddb-media:\/\/|data:|blob:)/i.test(value)) return;
  if (!isKnowledgeMediaReference(value)) {
    addIssue(issues, `${source} 中存在无法识别的媒体引用；为避免误判，云端未引用对象不会标为待复核。`);
    return;
  }
  if (!value.startsWith('supabase-storage://')) return;
  const match = CLOUD_REFERENCE.exec(value);
  if (!match) {
    addIssue(issues, `${source} 中存在格式异常的 Supabase Storage 引用。`);
    return;
  }
  const referencedOwner = match[1].toLowerCase();
  if (referencedOwner !== ownerId.toLowerCase()) {
    addIssue(issues, `${source} 中包含其他所有者的云端媒体引用；本次盘点不能据此判定未引用对象。`);
    return;
  }
  const path = normalizeOwnedStoragePath(ownerId, `${referencedOwner}/${match[2]}`);
  if (!path) {
    addIssue(issues, `${source} 中包含越界或不安全的 Storage 路径。`);
    return;
  }
  referenceCounts.set(path, (referenceCounts.get(path) || 0) + 1);
}

function addHtmlReferences(
  content: unknown,
  ownerId: string,
  referenceCounts: Map<string, number>,
  issues: string[],
  source: string,
): void {
  if (typeof content !== 'string') {
    addIssue(issues, `${source} 的正文不是文本，媒体引用扫描不完整。`);
    return;
  }
  for (const candidate of collectRichMediaReferenceCandidates(content)) {
    if (/^supabase-storage:\/\//i.test(candidate) && !isKnowledgeMediaReference(candidate)) {
      addIssue(issues, `${source} 中存在格式异常的云端媒体引用。`);
    }
  }
  for (const reference of collectKnowledgeMediaReferences(content)) {
    addCloudReference(reference, ownerId, referenceCounts, issues, source);
  }
}

function addWorkspaceNotes(
  state: unknown,
  ownerId: string,
  referenceCounts: Map<string, number>,
  issues: string[],
  source: string,
): void {
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    addIssue(issues, `${source} 工作区不是有效对象，媒体引用扫描不完整。`);
    return;
  }
  const notes = (state as { notes?: unknown }).notes;
  if (!Array.isArray(notes)) {
    addIssue(issues, `${source} 工作区的知识笔记列表无法读取。`);
    return;
  }
  notes.forEach((note, index) => {
    if (!note || typeof note !== 'object' || Array.isArray(note)) {
      addIssue(issues, `${source} 第 ${index + 1} 张知识卡片格式异常。`);
      return;
    }
    addHtmlReferences((note as { content?: unknown }).content, ownerId, referenceCounts, issues, `${source} 知识卡片`);
  });
}

function readJsonStorage(storage: Storage, key: string, issues: string[]): { present: boolean; value?: unknown } {
  let raw: string | null;
  try { raw = storage.getItem(key); }
  catch {
    addIssue(issues, `无法读取浏览器存储键 ${key}，媒体引用扫描不完整。`);
    return { present: false };
  }
  if (raw === null) return { present: false };
  try { return { present: true, value: JSON.parse(raw) as unknown }; }
  catch {
    addIssue(issues, `浏览器存储键 ${key} 不是有效 JSON，媒体引用扫描不完整。`);
    return { present: true };
  }
}

function addNestedReferences(
  value: unknown,
  ownerId: string,
  referenceCounts: Map<string, number>,
  issues: string[],
  source: string,
  depth = 0,
): void {
  if (depth > 20) {
    addIssue(issues, `${source} 的撤销数据嵌套过深，媒体引用扫描不完整。`);
    return;
  }
  if (typeof value === 'string') {
    addHtmlReferences(value, ownerId, referenceCounts, issues, source);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => addNestedReferences(item, ownerId, referenceCounts, issues, source, depth + 1));
    return;
  }
  if (value && typeof value === 'object') {
    Object.values(value as Record<string, unknown>).forEach((item) =>
      addNestedReferences(item, ownerId, referenceCounts, issues, source, depth + 1));
  }
}

function collectBrowserReferences(
  ownerId: string,
  referenceCounts: Map<string, number>,
  pendingCleanupPaths: Set<string>,
  pendingReconciliationPaths: Set<string>,
  issues: string[],
): boolean {
  const legacy = readJsonStorage(window.localStorage, LEGACY_STORAGE_KEY, issues);
  if (legacy.present) addWorkspaceNotes(legacy.value, ownerId, referenceCounts, issues, '旧版 localStorage 镜像');

  const knowledgeUndo = readJsonStorage(window.sessionStorage, KNOWLEDGE_UNDO_KEY, issues);
  if (knowledgeUndo.present) {
    if (!Array.isArray(knowledgeUndo.value)) addIssue(issues, '新版知识库撤销队列格式异常。');
    else knowledgeUndo.value.forEach((entry, index) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        addIssue(issues, `新版知识库撤销队列第 ${index + 1} 项格式异常。`);
        return;
      }
      const note = (entry as { note?: { content?: unknown } }).note;
      if (!note || typeof note.content !== 'string') {
        addIssue(issues, `新版知识库撤销队列第 ${index + 1} 项缺少可读取的知识卡片。`);
        return;
      }
      addHtmlReferences(note.content, ownerId, referenceCounts, issues, `新版撤销队列第 ${index + 1} 项`);
    });
  }

  const legacyUndo = readJsonStorage(window.sessionStorage, LEGACY_UNDO_KEY, issues);
  if (legacyUndo.present) {
    if (!Array.isArray(legacyUndo.value)) addIssue(issues, '旧版撤销队列格式异常。');
    else legacyUndo.value.forEach((entry, index) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        addIssue(issues, `旧版撤销队列第 ${index + 1} 项格式异常。`);
        return;
      }
      const item = entry as { mediaCandidates?: unknown; patch?: unknown };
      if (item.mediaCandidates !== undefined && !Array.isArray(item.mediaCandidates)) {
        addIssue(issues, `旧版撤销队列第 ${index + 1} 项的媒体候选列表格式异常。`);
      } else if (Array.isArray(item.mediaCandidates)) {
        item.mediaCandidates.forEach((reference) => addCloudReference(reference, ownerId, referenceCounts, issues, '旧版撤销队列'));
      }
      if (item.patch) addNestedReferences(item.patch, ownerId, referenceCounts, issues, '旧版撤销补丁');
      if (!item.patch && item.mediaCandidates === undefined) {
        addIssue(issues, `旧版撤销队列第 ${index + 1} 项缺少媒体保护信息。`);
      }
    });
  }

  const olderUndo = readJsonStorage(window.sessionStorage, OLDER_LEGACY_UNDO_KEY, issues);
  if (olderUndo.present) {
    const snapshot = (olderUndo.value as { snapshot?: unknown } | null)?.snapshot;
    if (typeof snapshot !== 'string') addIssue(issues, '旧版历史撤销快照无法读取。');
    else {
      try {
        addWorkspaceNotes(JSON.parse(snapshot) as unknown, ownerId, referenceCounts, issues, '旧版历史撤销快照');
      } catch { addIssue(issues, '旧版历史撤销快照不是有效 JSON。'); }
    }
  }

  const now = Date.now();
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key?.startsWith(LOCAL_LEASE_PREFIX)) continue;
      const lease = readJsonStorage(window.localStorage, key, issues) as { present: boolean; value?: { expiresAt?: unknown; references?: unknown } };
      if (!lease.value) continue;
      const expiresAt = Number(lease.value.expiresAt);
      if (!Number.isFinite(expiresAt)) {
        addIssue(issues, `媒体租约 ${key} 的过期时间无效。`);
        continue;
      }
      if (expiresAt <= now) continue; // Read-only: expired leases are ignored, never removed here.
      if (!Array.isArray(lease.value.references)) {
        addIssue(issues, `媒体租约 ${key} 的引用列表无效。`);
        continue;
      }
      lease.value.references.forEach((reference) =>
        addCloudReference(reference, ownerId, referenceCounts, issues, `媒体租约 ${key}`));
    }
  } catch {
    addIssue(issues, '无法完整枚举跨标签页媒体租约。');
  }

  let reconciliationQueueReadable = false;
  try {
    const reconciliationEntries = readMediaReconciliationQueue(window.localStorage, ownerId);
    reconciliationEntries.forEach((entry) => {
      const parsed = parsePrivateMediaReference(entry.reference);
      if (!parsed || parsed.ownerId !== ownerId) {
        addIssue(issues, '新版媒体待核验队列包含无效或其他所有者的引用；云端盘点不完整。');
        return;
      }
      pendingReconciliationPaths.add(parsed.path);
    });
    reconciliationQueueReadable = true;
  } catch (cause) {
    addIssue(issues, `新版媒体待核验队列无法完整读取：${(cause as Error)?.message || '未知错误'}`);
  }

  const pendingQueue = readJsonStorage(window.localStorage, `${PENDING_STORAGE_GC_PREFIX}${ownerId}`, issues);
  if (pendingQueue.present) {
    if (!Array.isArray(pendingQueue.value)) addIssue(issues, '旧版云端附件重试队列格式异常。');
    else pendingQueue.value.forEach((item) => {
      // V21.2.10 persisted strings; accept the older object shape as well.
      const path = typeof item === 'string'
        ? item
        : item && typeof item === 'object' ? (item as { path?: unknown }).path : null;
      const normalized = normalizeOwnedStoragePath(ownerId, path);
      if (!normalized) addIssue(issues, '旧版云端附件重试队列包含无效路径。');
      else pendingCleanupPaths.add(normalized);
    });
  }

  try {
    document.querySelectorAll<HTMLElement>('[data-rich-editor]').forEach((editor) => {
      addHtmlReferences(editor.innerHTML, ownerId, referenceCounts, issues, '当前打开的富文本编辑器');
      const session = (editor.closest('.rich-editor-shell') as (HTMLElement & { _richMediaSession?: { uploadedRefs?: unknown } }) | null)?._richMediaSession;
      if (Array.isArray(session?.uploadedRefs)) {
        session.uploadedRefs.forEach((reference) =>
          addCloudReference(reference, ownerId, referenceCounts, issues, '当前编辑器媒体暂存区'));
      }
    });
  } catch {
    addIssue(issues, '无法读取当前富文本编辑器草稿，媒体引用扫描不完整。');
  }
  return reconciliationQueueReadable;
}

async function collectReferenceContext(ownerId: string, issues: string[]) {
  const referenceCounts = new Map<string, number>();
  const pendingCleanupPaths = new Set<string>();
  const pendingReconciliationPaths = new Set<string>();
  const localRow = await getWorkspaceRow();
  if (!localRow) addIssue(issues, '当前浏览器没有已初始化的工作区，不能判定云端未引用对象。');
  else addWorkspaceNotes(localRow.state, ownerId, referenceCounts, issues, '当前本地');

  const remote = await fetchRemoteWorkspace();
  if (!remote) addIssue(issues, '云端尚无工作区记录；本次不会标记任何未引用对象。');
  else if (remote.user_id.toLowerCase() !== ownerId.toLowerCase()) {
    addIssue(issues, '云端工作区所有者与当前登录账号不一致。');
  } else addWorkspaceNotes(remote.state, ownerId, referenceCounts, issues, '当前云端');

  const recoveryRows = await listRecoverySnapshots();
  recoveryRows.forEach((snapshot, index) => {
    try {
      addWorkspaceNotes(JSON.parse(snapshot.raw) as unknown, ownerId, referenceCounts, issues, `本地恢复快照第 ${index + 1} 项`);
    } catch {
      addIssue(issues, `本地恢复快照 ${snapshot.id} 不是有效 JSON，未引用状态不能确定。`);
    }
  });

  const reconciliationQueueReadable = collectBrowserReferences(
    ownerId, referenceCounts, pendingCleanupPaths, pendingReconciliationPaths, issues,
  );
  return {
    referenceCounts,
    pendingCleanupPaths,
    pendingReconciliationPaths,
    reconciliationQueueReadable,
    localUpdatedAt: localRow?.updatedAt || '',
    remote,
  };
}

async function listStorageFolder(
  client: NonNullable<Awaited<ReturnType<typeof getSupabaseClient>>>,
  ownerId: string,
  folderPath: string,
  output: ListedStorageObject[],
  budget: StorageTraversalBudget,
  depth = 0,
): Promise<void> {
  if (depth > MAX_CLOUD_MEDIA_FOLDER_DEPTH) throw new Error('Storage 文件夹嵌套层级超过安全上限，已停止扫描。');
  let offset = 0;
  while (true) {
    const { data, error } = await client.storage.from(BUCKET).list(folderPath, {
      limit: CLOUD_MEDIA_PAGE_SIZE,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Supabase Storage 返回了无效的对象列表。');
    for (const entry of data) {
      budget.entries += 1;
      if (budget.entries > MAX_CLOUD_MEDIA_SCAN_ENTRIES) {
        throw new Error(`Storage 目录项超过 ${MAX_CLOUD_MEDIA_SCAN_ENTRIES.toLocaleString('en-US')} 项的盘点上限；已停止判定。`);
      }
      if (!entry || typeof entry.name !== 'string') throw new Error('Supabase Storage 返回了格式异常的目录项。');
      const path = buildOwnedStoragePath(ownerId, folderPath, entry.name);
      if (!path) throw new Error('Supabase Storage 返回了当前账号目录之外或包含路径穿越字符的对象。');
      if (entry.id === null) {
        await listStorageFolder(client, ownerId, path, output, budget, depth + 1);
        continue;
      }
      if (typeof entry.id !== 'string' || !entry.id) throw new Error('Supabase Storage 返回了无法识别的文件目录项。');
      const size = Number(entry.metadata?.size);
      if (!Number.isSafeInteger(size) || size < 0) throw new Error(`Storage 对象 ${entry.name} 的大小元数据无效。`);
      output.push({
        ownerId,
        path,
        name: entry.name,
        size,
        contentType: String(entry.metadata?.mimetype || entry.metadata?.contentType || 'application/octet-stream'),
        createdAt: String(entry.created_at || ''),
        updatedAt: String(entry.updated_at || ''),
      });
      if (output.length > MAX_CLOUD_MEDIA_SCAN_OBJECTS) {
        throw new Error(`Storage 对象超过 ${MAX_CLOUD_MEDIA_SCAN_OBJECTS.toLocaleString('en-US')} 项的盘点上限；已停止判定。`);
      }
    }
    if (data.length < CLOUD_MEDIA_PAGE_SIZE) break;
    offset += data.length;
    if (offset > MAX_CLOUD_MEDIA_SCAN_OBJECTS) {
      throw new Error('Storage 分页偏移超过安全上限，已停止扫描。');
    }
  }
}

/**
 * Read-only inventory for the current authenticated user's private Storage
 * folder. It unions local, remote, Recovery, Undo, active editor and cross-tab
 * lease references. It never uploads, updates, moves or removes any object.
 */
export async function inspectCloudMediaRepository(): Promise<CloudMediaInventoryReport> {
  const issues: string[] = [];
  const client = await getSupabaseClient();
  if (!client) throw new Error('尚未配置 Supabase。');
  if (!client.storage || typeof client.storage.from !== 'function') throw new Error('当前 Supabase SDK 未提供 Storage API。');
  const { data, error } = await client.auth.getUser();
  if (error) throw error;
  if (!data.user) throw new Error('请先登录 Supabase，再盘点当前账号的私有媒体。');
  const ownerId = data.user.id.toLowerCase();

  let referenceCounts = new Map<string, number>();
  let pendingCleanupPaths = new Set<string>();
  let pendingReconciliationPaths = new Set<string>();
  let reconciliationQueueReadable = false;
  let localUpdatedAt = '';
  let remoteRevision: number | null = null;
  let remoteUpdatedAt = '';
  let objects: ListedStorageObject[] = [];

  try {
    const context = await collectReferenceContext(ownerId, issues);
    referenceCounts = context.referenceCounts;
    pendingCleanupPaths = context.pendingCleanupPaths;
    pendingReconciliationPaths = context.pendingReconciliationPaths;
    reconciliationQueueReadable = context.reconciliationQueueReadable;
    localUpdatedAt = context.localUpdatedAt;
    remoteRevision = context.remote?.revision ?? null;
    remoteUpdatedAt = context.remote?.updated_at || '';
  } catch (cause) {
    addIssue(issues, `读取本地/云端工作区引用时失败：${(cause as Error)?.message || '未知错误'}`);
  }

  try {
    await listStorageFolder(client, ownerId, ownerId, objects, { entries: 0 });
  } catch (cause) {
    addIssue(issues, `读取私有 Storage 对象列表失败：${(cause as Error)?.message || '未知错误'}`);
  }

  const scanComplete = issues.length === 0;
  const listedObjectPaths = new Set(objects.map((object) => object.path));
  const summary = summarizeCloudMediaInventory({ objects, referenceCounts, scanComplete });
  const entries: CloudMediaInventoryEntry[] = summary.entries.map((entry) => ({
    ...entry,
    pendingCleanup: pendingCleanupPaths.has(entry.path),
    pendingReconciliation: pendingReconciliationPaths.has(entry.path),
  })).sort((left, right) => {
    if (left.referenced !== right.referenced) return left.referenced ? 1 : -1;
    return right.size - left.size;
  });

  return {
    scannedAt: new Date().toISOString(),
    scanComplete,
    issues,
    ownerId,
    localUpdatedAt,
    remoteRevision,
    remoteUpdatedAt,
    totalObjects: summary.totalObjects,
    totalBytes: summary.totalBytes,
    referencedObjects: summary.referencedObjects,
    referencedBytes: summary.referencedBytes,
    reviewAsUnusedObjects: summary.reviewAsUnusedObjects,
    reviewAsUnusedBytes: summary.reviewAsUnusedBytes,
    pendingCleanupObjects: entries.filter((entry) => entry.pendingCleanup).length,
    pendingReconciliationEntries: reconciliationQueueReadable ? pendingReconciliationPaths.size : null,
    pendingReconciliationPresentObjects: scanComplete && reconciliationQueueReadable
      ? entries.filter((entry) => entry.pendingReconciliation).length
      : null,
    pendingReconciliationMissingObjects: scanComplete && reconciliationQueueReadable
      ? [...pendingReconciliationPaths].filter((path) => !objects.some((object) => object.path === path)).length
      : null,
    entries,
  };
}
