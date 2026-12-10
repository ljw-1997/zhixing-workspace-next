import { collectKnowledgeMediaReferences, isKnowledgeMediaReference } from '../domain/knowledge/knowledge-utils.mjs';
import { collectRichMediaReferenceCandidates } from '../domain/media/cloud-media-utils.mjs';
import { listRecoverySnapshots } from '../infrastructure/db/workspaceRepository';
import { getSupabaseClient } from '../infrastructure/supabase/client';
import { fetchRemoteWorkspace } from './supabaseWorkspaceService';

const LEGACY_UNDO_KEY = 'embedded-lab-delete-undo-v2';
const OLDER_LEGACY_UNDO_KEY = 'embedded-lab-delete-undo-v1';

function addReference(value: unknown, target: Set<string>): void {
  if (typeof value === 'string' && /^(?:blob|data):/i.test(value)) return;
  if (typeof value !== 'string' || !isKnowledgeMediaReference(value)) {
    throw new Error('媒体撤销/暂存记录包含无法识别的附件引用，已停止清理。');
  }
  target.add(value);
}

function addNoteContents(state: unknown, target: Set<string>): void {
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('媒体保护快照不是有效工作区对象。');
  const notes = (state as { notes?: unknown }).notes;
  if (!Array.isArray(notes)) throw new Error('媒体保护快照缺少有效的知识笔记列表。');
  for (const note of notes) {
    if (!note || typeof note !== 'object' || Array.isArray(note) || typeof (note as { content?: unknown }).content !== 'string') {
      throw new Error('媒体保护快照中存在无法读取的知识卡片。');
    }
    const content = (note as { content: string }).content;
    for (const candidate of collectRichMediaReferenceCandidates(content)) {
      if (/^(?:supabase-storage|indexeddb-media):\/\//i.test(candidate) && !isKnowledgeMediaReference(candidate)) {
        throw new Error('媒体保护快照包含格式异常的稳定附件引用，已停止清理。');
      }
    }
    collectKnowledgeMediaReferences(content).forEach((reference) => target.add(reference));
  }
}

function addNestedReferences(value: unknown, target: Set<string>, depth = 0): void {
  if (depth > 20) throw new Error('旧版撤销补丁嵌套过深，已停止附件清理。');
  if (typeof value === 'string') {
    if (isKnowledgeMediaReference(value)) target.add(value);
    for (const candidate of collectRichMediaReferenceCandidates(value)) {
      if (/^(?:supabase-storage|indexeddb-media):\/\//i.test(candidate) && !isKnowledgeMediaReference(candidate)) {
        throw new Error('旧版撤销数据包含格式异常的稳定附件引用，已停止清理。');
      }
    }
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
 * Additional roots not covered by the normal current-workspace/lease check:
 * Dexie recovery snapshots, the old V21 Undo queue, the remote workspace and
 * editors that have not yet written their latest HTML to IndexedDB.
 * Any unreadable source throws, deliberately cancelling cleanup.
 */
export async function collectAdditionalProtectedMediaReferences(): Promise<Set<string>> {
  const protectedReferences = new Set<string>();

  const snapshots = await listRecoverySnapshots();
  snapshots.forEach((snapshot) => {
    addNoteContents(JSON.parse(snapshot.raw) as unknown, protectedReferences);
  });

  const client = await getSupabaseClient();
  if (client) {
    const { data, error } = await client.auth.getUser();
    if (error) throw error;
    if (data.user) {
      const remote = await fetchRemoteWorkspace();
      if (remote) addNoteContents(remote.state, protectedReferences);
    }
  }

  const legacyUndoRaw = sessionStorage.getItem(LEGACY_UNDO_KEY);
  if (legacyUndoRaw) {
    const entries = JSON.parse(legacyUndoRaw) as unknown;
    if (!Array.isArray(entries)) throw new Error('旧版撤销队列格式异常，已停止附件清理。');
    entries.forEach((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new Error('旧版撤销队列项格式异常，已停止附件清理。');
      }
      const item = entry as { mediaCandidates?: unknown; patch?: unknown };
      if (item.mediaCandidates !== undefined && !Array.isArray(item.mediaCandidates)) {
        throw new Error('旧版撤销队列媒体候选列表格式异常，已停止附件清理。');
      }
      if (Array.isArray(item.mediaCandidates)) item.mediaCandidates.forEach((reference) => addReference(reference, protectedReferences));
      if (item.patch) addNestedReferences(item.patch, protectedReferences);
      if (!item.patch && item.mediaCandidates === undefined) {
        throw new Error('旧版撤销队列缺少媒体保护信息，已停止附件清理。');
      }
    });
  }

  const olderUndoRaw = sessionStorage.getItem(OLDER_LEGACY_UNDO_KEY);
  if (olderUndoRaw) {
    const olderUndo = JSON.parse(olderUndoRaw) as { snapshot?: unknown } | null;
    if (typeof olderUndo?.snapshot !== 'string') throw new Error('旧版历史撤销快照无法读取，已停止附件清理。');
    addNoteContents(JSON.parse(olderUndo.snapshot) as unknown, protectedReferences);
  }

  document.querySelectorAll<HTMLElement>('[data-rich-editor]').forEach((editor) => {
    addNoteContents({ notes: [{ content: editor.innerHTML }] }, protectedReferences);
    const session = (editor.closest('.rich-editor-shell') as (HTMLElement & { _richMediaSession?: { uploadedRefs?: unknown } }) | null)?._richMediaSession;
    if (Array.isArray(session?.uploadedRefs)) session.uploadedRefs.forEach((reference) => addReference(reference, protectedReferences));
  });

  return protectedReferences;
}
