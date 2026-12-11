import type { WorkspaceV5 } from '../domain/workspace/types';
import {
  collectWorkspaceBackupMediaReferences,
  MAX_BACKUP_MEDIA_ITEMS,
  rewriteWorkspaceBackupMediaReferences,
} from '../domain/backup/workspace-backup-utils.mjs';
import { normalizeWorkspace, workspaceFingerprint } from '../domain/workspace/workspace-normalizer.mjs';
import { getStableLocalMediaId, buildPrivateMediaObjectPath, createPrivateMediaReference, parsePrivateMediaReference, isSupportedPrivateMediaMime, getPrivateMediaExtension, assertPrivateMediaBlob } from '../domain/media/private-media-utils.mjs';
import {
  getWorkspaceMediaDataMime,
  normalizeLegacyWorkspaceMediaMime,
  parseWorkspaceMediaDataUrl,
  runBoundedConcurrent,
} from '../domain/media/workspace-media-sync-utils.mjs';
import { enqueueMediaReconciliationReferences, removeMediaReconciliationReferences } from '../domain/media/media-reconciliation-queue.mjs';
import { getLocalMediaStore, type LocalMediaRecord } from '../infrastructure/media/legacyMediaStore';
import { getSignedInUser } from './supabaseWorkspaceService';
import { uploadPrivateMediaObject } from '../infrastructure/supabase/mediaStorage';

export interface WorkspaceMediaSyncStats {
  referencedObjects: number;
  localObjects: number;
  uploadedObjects: number;
  reusedObjects: number;
  uploadedBytes: number;
  reusedBytes: number;
}

export interface WorkspaceMediaPreparationProgress {
  phase: 'scanning' | 'uploading' | 'rewriting';
  completed: number;
  total: number;
  message: string;
}

export interface PreparedWorkspaceMedia {
  state: WorkspaceV5;
  originalFingerprint: string;
  fingerprint: string;
  changed: boolean;
  uploadedReferences: string[];
  referenceMap: Map<string, string>;
  mediaStats: WorkspaceMediaSyncStats;
}

interface UploadCandidate {
  source: string;
  reference: string;
  objectId: string;
  name: string;
  mime: string;
  kind: 'local' | 'data';
}

function report(
  listener: ((progress: WorkspaceMediaPreparationProgress) => void) | undefined,
  progress: WorkspaceMediaPreparationProgress,
): void {
  try { listener?.(progress); } catch { /* Progress UI must not interrupt media transfer. */ }
}

function newMediaObjectId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  throw new Error('当前浏览器无法生成安全的媒体对象 ID，请升级浏览器后重试。');
}

function safeMediaName(value: unknown): string {
  return String(value || 'attachment.bin')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[\u0000-\u001f\u007f]/g, '_')
    .slice(0, 180) || 'attachment.bin';
}

/**
 * Prepare an immutable workspace snapshot for a user-confirmed cloud push.
 *
 * Local IndexedDB references retain their UUID as the cloud object ID, making
 * interrupted retries idempotent. Inline data URLs receive a fresh UUID for
 * this preparation attempt. Every candidate is durably queued before the first
 * upload starts; the queue is only a reconciliation ledger and never deletes
 * an object. The caller must still commit the returned JSON through revision
 * compare-and-swap before applying the rewritten references locally.
 */
export async function prepareWorkspaceMediaForCloud(
  input: WorkspaceV5,
  onProgress?: (progress: WorkspaceMediaPreparationProgress) => void,
): Promise<PreparedWorkspaceMedia> {
  const snapshot = normalizeWorkspace(structuredClone(input), { strict: true }) as WorkspaceV5;
  const originalFingerprint = workspaceFingerprint(snapshot);
  const references = collectWorkspaceBackupMediaReferences(snapshot);
  if (references.length > MAX_BACKUP_MEDIA_ITEMS) throw new Error('附件数量超过工作区媒体同步安全上限。');

  const emptyStats: WorkspaceMediaSyncStats = {
    referencedObjects: references.length,
    localObjects: 0,
    uploadedObjects: 0,
    reusedObjects: 0,
    uploadedBytes: 0,
    reusedBytes: 0,
  };
  if (!references.length) {
    return {
      state: snapshot,
      originalFingerprint,
      fingerprint: originalFingerprint,
      changed: false,
      uploadedReferences: [],
      referenceMap: new Map(),
      mediaStats: emptyStats,
    };
  }

  report(onProgress, { phase: 'scanning', completed: 0, total: references.length, message: '正在检查工作区附件引用…' });
  const user = await getSignedInUser();
  if (!user) throw new Error('请先登录 Supabase，再同步工作区媒体。');
  const ownerId = user.id.toLowerCase();

  const localReferences = references.filter((reference) => reference.startsWith('indexeddb-media://'));
  const dataReferences = references.filter((reference) => reference.startsWith('data:'));
  const cloudReferences = references.filter((reference) => reference.startsWith('supabase-storage://'));
  for (const reference of cloudReferences) {
    const parsed = parsePrivateMediaReference(reference);
    if (!parsed) throw new Error('工作区包含格式异常的 Supabase Storage 引用，已停止云端写入。');
    if (parsed.ownerId !== ownerId) {
      throw new Error('工作区包含其他 Supabase 账号的私有附件。请使用原账号恢复附件，或先导出完整 ZIP 备份；当前推送已停止。');
    }
  }

  const mediaStore = localReferences.length ? getLocalMediaStore() : null;
  const localMetadata = new Map<string, LocalMediaRecord>();
  if (mediaStore) {
    const records = await mediaStore.list();
    records.forEach((record) => localMetadata.set(record.reference, record));
  }

  const candidates: UploadCandidate[] = [];
  for (const source of localReferences) {
    const objectId = getStableLocalMediaId(source);
    const metadata = localMetadata.get(source);
    if (!objectId || !metadata) {
      throw new Error('本机缺少附件元数据：' + source + '。为防止生成失效引用，已停止云端写入。');
    }
    const mime = normalizeLegacyWorkspaceMediaMime(metadata.type || 'application/octet-stream');
    if (!isSupportedPrivateMediaMime(mime)) {
      throw new Error('本机附件类型不受支持：' + safeMediaName(metadata.name) + '。为防止其他设备无法读取，已停止云端写入。');
    }
    const name = safeMediaName(metadata.name || 'attachment.bin');
    const path = buildPrivateMediaObjectPath(ownerId, objectId, mime, name);
    const objectName = path.slice(path.lastIndexOf('/') + 1);
    candidates.push({
      source,
      objectId,
      name,
      mime,
      kind: 'local',
      reference: createPrivateMediaReference(ownerId, objectName),
    });
  }

  for (const source of dataReferences) {
    const mime = getWorkspaceMediaDataMime(source);
    if (!isSupportedPrivateMediaMime(mime)) {
      throw new Error('旧版内嵌附件类型不受支持，已停止云端写入。');
    }
    const objectId = newMediaObjectId();
    const name = 'legacy.' + getPrivateMediaExtension(mime);
    const path = buildPrivateMediaObjectPath(ownerId, objectId, mime, name);
    const objectName = path.slice(path.lastIndexOf('/') + 1);
    candidates.push({
      source,
      objectId,
      name,
      mime,
      kind: 'data',
      reference: createPrivateMediaReference(ownerId, objectName),
    });
  }

  // Queue all prospective object references before upload. A failed or
  // interrupted request may have reached Storage even if the browser never
  // received its response. The later reconciler must check local + remote roots.
  if (candidates.length) {
    let storage: Storage;
    try { storage = window.localStorage; }
    catch { throw new Error('浏览器无法访问持久媒体核验队列；为避免产生无法跟踪的云端附件，已停止上传。'); }
    enqueueMediaReconciliationReferences(storage, ownerId, candidates.map((candidate) => candidate.reference));
  }

  const stats: WorkspaceMediaSyncStats = {
    ...emptyStats,
    localObjects: candidates.length,
  };
  const referenceMap = new Map<string, string>();
  const uploadedReferences: string[] = [];
  let completed = 0;
  report(onProgress, {
    phase: 'uploading',
    completed,
    total: candidates.length,
    message: candidates.length ? '正在上传工作区附件…' : '工作区附件已是云端引用，无需上传。',
  });

  if (candidates.length) {
    if (!mediaStore && candidates.some((candidate) => candidate.kind === 'local')) {
      throw new Error('本地 IndexedDB 附件库不可用，已停止云端写入。');
    }
    await runBoundedConcurrent(candidates, async (candidate) => {
      let blob: Blob;
      if (candidate.kind === 'local') {
        blob = await mediaStore!.getBlob(candidate.source);
      } else {
        const parsed = parseWorkspaceMediaDataUrl(candidate.source);
        blob = parsed.blob;
        if (parsed.mime !== candidate.mime) throw new Error('旧版内嵌附件 MIME 在读取期间发生变化。');
      }
      assertPrivateMediaBlob(blob);
      const uploaded = await uploadPrivateMediaObject(blob, {
        ownerId,
        stableObjectId: candidate.objectId,
        name: candidate.name,
        mime: candidate.mime,
      });
      const parsed = parsePrivateMediaReference(uploaded.reference);
      if (!parsed || parsed.ownerId !== ownerId || parsed.reference !== candidate.reference
        || uploaded.path !== parsed.path) {
        throw new Error('Supabase Storage 返回的媒体路径与本次稳定上传路径不一致；已停止工作区推送。');
      }
      referenceMap.set(candidate.source, uploaded.reference);
      uploadedReferences.push(uploaded.reference);
      if (uploaded.newlyCreated) {
        stats.uploadedObjects += 1;
        stats.uploadedBytes += blob.size;
      } else {
        stats.reusedObjects += 1;
        stats.reusedBytes += blob.size;
      }
      completed += 1;
      report(onProgress, {
        phase: 'uploading',
        completed,
        total: candidates.length,
        message: '已准备附件 ' + completed + '/' + candidates.length + '…',
      });
      return uploaded.reference;
    });
  }

  report(onProgress, { phase: 'rewriting', completed: 0, total: 1, message: '正在替换工作区媒体引用…' });
  const rewritten = referenceMap.size
    ? rewriteWorkspaceBackupMediaReferences(snapshot, referenceMap)
    : snapshot;
  const preparedState = normalizeWorkspace(rewritten, { strict: true }) as WorkspaceV5;
  const remaining = collectWorkspaceBackupMediaReferences(preparedState);
  const unresolved = remaining.filter((reference) =>
    /^(?:indexeddb-media:\/\/|data:|blob:)/i.test(reference),
  );
  if (unresolved.length) {
    throw new Error('云端工作区仍包含本机专属附件引用；为避免其他设备出现破图，已停止推送。');
  }
  for (const reference of remaining) {
    const parsed = parsePrivateMediaReference(reference);
    if (!parsed || parsed.ownerId !== ownerId) {
      throw new Error('转换后的工作区仍包含当前账号无法读取的私有附件引用；已停止推送。');
    }
  }

  return {
    state: preparedState,
    originalFingerprint,
    fingerprint: workspaceFingerprint(preparedState),
    changed: referenceMap.size > 0,
    uploadedReferences,
    referenceMap,
    mediaStats: stats,
  };
}


/**
 * Remove only the reconciliation markers belonging to this prepared snapshot,
 * and only after the caller has received a successful remote revision-CAS
 * acknowledgement. A failed/ambiguous push must leave the queue untouched.
 */
export async function acknowledgePreparedWorkspaceMedia(
  prepared: PreparedWorkspaceMedia,
): Promise<number> {
  if (!prepared || !Array.isArray(prepared.uploadedReferences)) {
    throw new Error('媒体提交确认对象无效。');
  }
  const references = [...new Set(prepared.uploadedReferences)];
  if (!references.length) return 0;

  const user = await getSignedInUser();
  if (!user) throw new Error('媒体上传已完成，但当前账号已退出；待核验队列将保留。');
  const ownerId = user.id.toLowerCase();
  for (const reference of references) {
    const parsed = parsePrivateMediaReference(reference);
    if (!parsed || parsed.ownerId !== ownerId) {
      throw new Error('媒体提交确认包含其他账号或格式无效的对象引用；待核验队列未清除。');
    }
  }

  let storage: Storage;
  try { storage = window.localStorage; }
  catch { throw new Error('浏览器无法访问持久媒体核验队列；云端提交已成功，但待核验记录仍需人工处理。'); }
  return removeMediaReconciliationReferences(storage, ownerId, references);
}
