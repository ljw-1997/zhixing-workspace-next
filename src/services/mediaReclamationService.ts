import { collectKnowledgeMediaReferences, isKnowledgeMediaReference } from '../domain/knowledge/knowledge-utils.mjs';
import { enqueueLegacyCleanupQueueReferences } from '../domain/media/cloud-media-utils.mjs';
import { getLocalMediaStore } from '../infrastructure/media/legacyMediaStore';
import { collectAdditionalProtectedMediaReferences } from './mediaReferenceSafety';
import { inspectMediaRepository, type MediaInventoryEntry } from './mediaRepository';

export const LOCAL_MEDIA_RECLAMATION_GRACE_MS = 60_000;
const LOCAL_MEDIA_LEASE_PREFIX = 'embedded-lab-media-lease-v1:';
const KNOWLEDGE_UNDO_KEY = 'zhixing-workspace-next.knowledge-delete-undo.v1';
const LEGACY_UNDO_KEY = 'embedded-lab-delete-undo-v2';
const OLDER_LEGACY_UNDO_KEY = 'embedded-lab-delete-undo-v1';

interface LocalMediaCandidate {
  reference: string;
  name: string;
  type: string;
  size: number;
  createdAt: number;
  lastReferencedAt: number;
}

let reclamationTimer: ReturnType<typeof setTimeout> | null = null;
let reclamationTimerAt = 0;
let reclamationPromise: Promise<number> | null = null;

function addContentReferences(content: unknown, target: Set<string>): void {
  if (typeof content !== 'string') throw new Error('知识卡片内容不是文本，已停止本地附件回收。');
  collectKnowledgeMediaReferences(content).forEach((reference) => target.add(reference));
}

function addWorkspaceReferences(value: unknown, target: Set<string>): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('浏览器工作区镜像格式异常，已停止本地附件回收。');
  }
  const notes = (value as { notes?: unknown }).notes;
  if (!Array.isArray(notes)) throw new Error('浏览器工作区镜像缺少知识卡片列表，已停止本地附件回收。');
  notes.forEach((note) => {
    if (!note || typeof note !== 'object' || Array.isArray(note)) {
      throw new Error('浏览器工作区镜像包含无效知识卡片，已停止本地附件回收。');
    }
    addContentReferences((note as { content?: unknown }).content, target);
  });
}

function addNestedReferences(value: unknown, target: Set<string>, depth = 0): void {
  if (depth > 24) throw new Error('附件撤销数据嵌套过深，已停止本地附件回收。');
  if (typeof value === 'string') {
    if (isKnowledgeMediaReference(value)) target.add(value);
    collectKnowledgeMediaReferences(value).forEach((reference) => target.add(reference));
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => addNestedReferences(item, target, depth + 1));
    return;
  }
  if (value && typeof value === 'object') {
    Object.values(value as Record<string, unknown>).forEach((item) => addNestedReferences(item, target, depth + 1));
  }
}

/**
 * Last-moment synchronous guard. The full async inventory already covers the
 * IndexedDB workspace and Recovery snapshots; this additionally re-reads
 * mutable browser mirrors, Undo queues, tab leases and open editor DOM directly
 * inside the conditional IndexedDB delete callback.
 */
function isProtectedByCurrentBrowserState(reference: string): boolean {
  try {
    const live = new Set<string>();
    const legacyRaw = window.localStorage.getItem('embedded-lab-workspace-v1');
    if (legacyRaw !== null) addWorkspaceReferences(JSON.parse(legacyRaw), live);

    const now = Date.now();
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key?.startsWith(LOCAL_MEDIA_LEASE_PREFIX)) continue;
      const raw = window.localStorage.getItem(key);
      const lease = raw === null ? null : JSON.parse(raw) as { expiresAt?: unknown; references?: unknown } | null;
      if (!lease || !Number.isFinite(Number(lease.expiresAt))) return true;
      if (Number(lease.expiresAt) <= now) continue;
      if (!Array.isArray(lease.references)) return true;
      lease.references.forEach((item) => {
        if (typeof item !== 'string' || !isKnowledgeMediaReference(item)) throw new Error('媒体租约格式异常。');
        live.add(item);
      });
    }

    const knowledgeUndoRaw = window.sessionStorage.getItem(KNOWLEDGE_UNDO_KEY);
    if (knowledgeUndoRaw !== null) {
      const entries = JSON.parse(knowledgeUndoRaw) as unknown;
      if (!Array.isArray(entries)) return true;
      entries.forEach((entry) => addNestedReferences(entry, live));
    }
    const legacyUndoRaw = window.sessionStorage.getItem(LEGACY_UNDO_KEY);
    if (legacyUndoRaw !== null) {
      const entries = JSON.parse(legacyUndoRaw) as unknown;
      if (!Array.isArray(entries)) return true;
      entries.forEach((entry) => addNestedReferences(entry, live));
    }
    const olderUndoRaw = window.sessionStorage.getItem(OLDER_LEGACY_UNDO_KEY);
    if (olderUndoRaw !== null) {
      const entry = JSON.parse(olderUndoRaw) as { snapshot?: unknown } | null;
      if (typeof entry?.snapshot !== 'string') return true;
      addWorkspaceReferences(JSON.parse(entry.snapshot), live);
    }

    document.querySelectorAll<HTMLElement>('[data-rich-editor]').forEach((editor) => {
      addContentReferences(editor.innerHTML, live);
      const session = (editor.closest('.rich-editor-shell') as (HTMLElement & {
        _richMediaSession?: { uploadedRefs?: unknown };
      }) | null)?._richMediaSession;
      if (Array.isArray(session?.uploadedRefs)) {
        session.uploadedRefs.forEach((item) => {
          if (typeof item !== 'string' || !isKnowledgeMediaReference(item)) throw new Error('编辑器媒体会话格式异常。');
          live.add(item);
        });
      }
    });
    return live.has(reference);
  } catch {
    // If any mutable protection source cannot be read, fail closed.
    return true;
  }
}

/** Persist cloud cleanup intent in the existing owner-scoped queue; never delete Cloud Storage here. */
export function enqueueRemovedKnowledgeMediaReferences(references: string[]): number {
  if (typeof window === 'undefined' || !Array.isArray(references) || !references.length) return 0;
  return enqueueLegacyCleanupQueueReferences(window.localStorage, references).added;
}

/** Schedule a conservative local-only sweep. The 60-second grace mirrors V21.2.10. */
export function scheduleLocalMediaReclamation(delay = LOCAL_MEDIA_RECLAMATION_GRACE_MS + 250): void {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') return;
  const dueAt = Date.now() + Math.max(0, Number(delay) || 0);
  if (reclamationTimer && reclamationTimerAt <= dueAt) return;
  if (reclamationTimer) clearTimeout(reclamationTimer);
  reclamationTimerAt = dueAt;
  reclamationTimer = setTimeout(() => {
    reclamationTimer = null;
    reclamationTimerAt = 0;
    reclaimUnreferencedLocalMedia().catch((cause) => {
      console.warn('[ZhixingMedia] Local attachment reclamation was deferred.', cause);
    });
  }, Math.max(0, dueAt - Date.now()));
}

/**
 * Reclaim local IndexedDB blobs only after complete inventories and additional
 * protection scans agree twice. A conditional delete rechecks the blob's
 * last-reference stamp and mutable same-browser roots. Cloud objects are never
 * deleted by this service.
 */
export async function reclaimUnreferencedLocalMedia(): Promise<number> {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') return 0;
  if (reclamationPromise) return reclamationPromise;

  const task = (async () => {
    const now = Date.now();
    const first = await inspectMediaRepository();
    if (!first.scanComplete) throw new Error('本地媒体引用扫描不完整；为避免误删，已停止回收。');
    const firstAdditional = await collectAdditionalProtectedMediaReferences();
    const firstImmediate = collectImmediateProtectedReferences();

    const firstCandidates = first.entries.filter((entry) =>
      isEligibleLocalOrphan(entry, now)
      && !firstAdditional.has(entry.reference)
      && !firstImmediate.has(entry.reference),
    );
    const hasRecentOrphans = first.entries.some((entry) =>
      isLocalMedia(entry.reference)
      && !entry.referenced
      && entry.lastReferencedAt > 0
      && now - entry.lastReferencedAt < LOCAL_MEDIA_RECLAMATION_GRACE_MS,
    );
    if (hasRecentOrphans) scheduleLocalMediaReclamation(LOCAL_MEDIA_RECLAMATION_GRACE_MS + 250);
    if (!firstCandidates.length) return 0;

    const second = await inspectMediaRepository();
    if (!second.scanComplete) throw new Error('本地媒体二次引用扫描不完整；为避免误删，已停止回收。');
    const secondAdditional = await collectAdditionalProtectedMediaReferences();
    const secondImmediate = collectImmediateProtectedReferences();
    const secondByReference = new Map(second.entries.map((entry) => [entry.reference, entry] as const));
    const confirmed: LocalMediaCandidate[] = [];

    for (const candidate of firstCandidates) {
      const current = secondByReference.get(candidate.reference);
      if (!current || !isEligibleLocalOrphan(current, Date.now())
        || current.name !== candidate.name
        || current.type !== candidate.type
        || current.size !== candidate.size
        || current.createdAt !== candidate.createdAt
        || current.lastReferencedAt !== candidate.lastReferencedAt
        || secondAdditional.has(candidate.reference)
        || secondImmediate.has(candidate.reference)) continue;
      confirmed.push({
        reference: current.reference,
        name: current.name,
        type: current.type,
        size: current.size,
        createdAt: current.createdAt,
        lastReferencedAt: current.lastReferencedAt,
      });
    }
    if (!confirmed.length) return 0;

    const expected = new Map(confirmed.map((entry) => [entry.reference, entry] as const));
    const store = getLocalMediaStore();
    if (typeof store.deleteManyIf !== 'function') {
      throw new Error('当前本地附件库不支持带条件删除；已停止自动回收。');
    }
    return store.deleteManyIf(confirmed.map((entry) => entry.reference), (reference, record) => {
      const candidate = expected.get(reference);
      if (!candidate) return false;
      const stamp = Math.max(0, Number(record?.lastReferencedAt) || 0);
      if (stamp !== candidate.lastReferencedAt) return false;
      if (stamp > 0 && Date.now() - stamp < LOCAL_MEDIA_RECLAMATION_GRACE_MS) return false;
      return !isProtectedByCurrentBrowserState(reference);
    });
  })();

  reclamationPromise = task;
  try {
    return await task;
  } finally {
    if (reclamationPromise === task) reclamationPromise = null;
  }
}

function isLocalMedia(reference: string): boolean {
  return reference.startsWith('indexeddb-media://');
}

function isEligibleLocalOrphan(entry: MediaInventoryEntry, now: number): boolean {
  if (!isLocalMedia(entry.reference) || entry.referenced || !entry.reviewAsUnused) return false;
  const stamp = Math.max(0, Number(entry.lastReferencedAt) || 0);
  return stamp === 0 || now - stamp >= LOCAL_MEDIA_RECLAMATION_GRACE_MS;
}

/** Synchronous roots are repeated just before the conditional delete transaction. */
function collectImmediateProtectedReferences(): Set<string> {
  const references = new Set<string>();
  const legacyRaw = window.localStorage.getItem('embedded-lab-workspace-v1');
  if (legacyRaw !== null) addWorkspaceReferences(JSON.parse(legacyRaw), references);

  const now = Date.now();
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index);
    if (!key?.startsWith(LOCAL_MEDIA_LEASE_PREFIX)) continue;
    const raw = window.localStorage.getItem(key);
    const lease = raw === null ? null : JSON.parse(raw) as { expiresAt?: unknown; references?: unknown } | null;
    if (!lease || !Number.isFinite(Number(lease.expiresAt))) throw new Error('媒体租约无法读取。');
    if (Number(lease.expiresAt) <= now) continue;
    if (!Array.isArray(lease.references)) throw new Error('媒体租约列表格式异常。');
    lease.references.forEach((reference) => {
      if (typeof reference !== 'string' || !isKnowledgeMediaReference(reference)) throw new Error('媒体租约包含无效引用。');
      references.add(reference);
    });
  }

  for (const [storage, key] of [
    [window.sessionStorage, KNOWLEDGE_UNDO_KEY],
    [window.sessionStorage, LEGACY_UNDO_KEY],
  ] as const) {
    const raw = storage.getItem(key);
    if (raw === null) continue;
    const entries = JSON.parse(raw) as unknown;
    if (!Array.isArray(entries)) throw new Error('撤销队列格式异常。');
    entries.forEach((entry) => addNestedReferences(entry, references));
  }
  const olderRaw = window.sessionStorage.getItem(OLDER_LEGACY_UNDO_KEY);
  if (olderRaw !== null) {
    const older = JSON.parse(olderRaw) as { snapshot?: unknown } | null;
    if (typeof older?.snapshot !== 'string') throw new Error('旧版撤销快照无法读取。');
    addWorkspaceReferences(JSON.parse(older.snapshot), references);
  }
  document.querySelectorAll<HTMLElement>('[data-rich-editor]').forEach((editor) => {
    addContentReferences(editor.innerHTML, references);
    const session = (editor.closest('.rich-editor-shell') as (HTMLElement & {
      _richMediaSession?: { uploadedRefs?: unknown };
    }) | null)?._richMediaSession;
    if (Array.isArray(session?.uploadedRefs)) {
      session.uploadedRefs.forEach((reference) => {
        if (typeof reference !== 'string' || !isKnowledgeMediaReference(reference)) throw new Error('编辑器附件引用格式异常。');
        references.add(reference);
      });
    }
  });
  return references;
}
