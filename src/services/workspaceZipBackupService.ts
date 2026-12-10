import type { WorkspaceV5 } from '../domain/workspace/types';
import {
  collectWorkspaceBackupMediaReferences,
  MAX_BACKUP_MEDIA_BYTES,
  MAX_BACKUP_MEDIA_ITEMS,
  MAX_FULL_BACKUP_BYTES,
  rewriteWorkspaceBackupMediaReferences,
  safeBackupFileName,
  validateFullBackupManifest,
} from '../domain/backup/workspace-backup-utils.mjs';
import { isKnowledgeMediaReference } from '../domain/knowledge/knowledge-utils.mjs';
import { normalizeWorkspace, workspaceFingerprint } from '../domain/workspace/workspace-normalizer.mjs';
import { getWorkspaceRow } from '../infrastructure/db/workspaceRepository';
import { getLocalMediaStore } from '../infrastructure/media/legacyMediaStore';
import { getSupabaseClient } from '../infrastructure/supabase/client';
import {
  discardKnowledgeMediaReferences,
  leaseKnowledgeMediaReferences,
  releaseKnowledgeMediaLeases,
  uploadKnowledgeMedia,
} from './knowledgeMediaRepository';

const CLOUD_REFERENCE = /^supabase-storage:\/\/knowledge-media\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/([a-z0-9][a-z0-9._-]{0,159})$/i;
const DATA_REFERENCE = /^data:(image\/(?:png|jpeg|gif|webp|avif|bmp)|application\/(?:pdf|zip|x-zip-compressed|x-zip|gzip|octet-stream|json|msword|vnd\.ms-excel|vnd\.ms-powerpoint|vnd\.openxmlformats-officedocument\.[a-z0-9.+-]+)|text\/(?:plain|csv|markdown));base64,([a-z0-9+/]+={0,2})$/i;
const MIME_EXTENSIONS: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
  'image/avif': 'avif', 'image/bmp': 'bmp', 'application/pdf': 'pdf',
  'application/zip': 'zip', 'application/x-zip-compressed': 'zip', 'application/x-zip': 'zip',
  'application/gzip': 'gz', 'application/octet-stream': 'bin', 'application/json': 'json',
  'text/plain': 'txt', 'text/csv': 'csv', 'text/markdown': 'md',
  'application/msword': 'doc', 'application/vnd.ms-excel': 'xls',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};

export interface BackupProgress {
  phase: 'reading' | 'collecting' | 'packing' | 'staging' | 'validating' | 'committing';
  completed: number;
  total: number;
  message: string;
}

export interface WorkspaceZipRestoreResult {
  mediaCount: number;
  mediaBytes: number;
  noteCount: number;
  reusedMediaCount: number;
  skippedUnreferencedCount: number;
}

type ProgressListener = (progress: BackupProgress) => void;
type CommitRestoredWorkspace = (state: WorkspaceV5, expectedFingerprint: string | null) => Promise<unknown>;

function getArchive(): LegacyBackupArchiveApi {
  const archive = window.EmbeddedBackupArchive;
  if (!archive || typeof archive.createZip !== 'function' || typeof archive.readZip !== 'function') {
    throw new Error('完整 ZIP 备份组件尚未加载。请刷新页面，或检查 legacy/backup-archive.js 是否存在。');
  }
  return archive;
}

function report(listener: ProgressListener | undefined, progress: BackupProgress): void {
  try { listener?.(progress); } catch { /* UI progress is advisory; it must not interrupt a backup. */ }
}

function parseDataUrl(reference: string): Blob {
  const match = DATA_REFERENCE.exec(reference);
  if (!match) throw new Error('备份包含无法识别的内嵌媒体数据。');
  const mime = match[1].toLowerCase();
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const blob = new Blob([bytes], { type: mime });
  if (blob.size <= 0 || blob.size > MAX_BACKUP_MEDIA_BYTES) {
    throw new Error('内嵌附件为空或超过 50 MiB 单文件上限。');
  }
  return blob;
}

function extensionFor(name: string, mime: string): string {
  const extension = String(name || '').toLowerCase().match(/\.([a-z0-9]{1,10})$/)?.[1];
  if (extension) return extension;
  return MIME_EXTENSIONS[mime] || 'bin';
}

function cloudReferenceParts(reference: string): { ownerId: string; objectName: string } {
  const match = CLOUD_REFERENCE.exec(reference);
  if (!match) throw new Error('备份包含格式无效的 Supabase Storage 引用。');
  return { ownerId: match[1].toLowerCase(), objectName: match[2] };
}

async function downloadCloudMedia(reference: string): Promise<Blob> {
  const { ownerId, objectName } = cloudReferenceParts(reference);
  const client = await getSupabaseClient();
  if (!client) throw new Error('完整备份包含云端附件，但当前浏览器尚未配置 Supabase。');
  const { data: authData, error: authError } = await client.auth.getUser();
  if (authError) throw authError;
  if (!authData.user || authData.user.id !== ownerId) {
    throw new Error('当前登录账号与备份中的云端附件所有者不一致。请使用原账号导出完整备份。');
  }
  const { data, error } = await client.storage.from('knowledge-media').download(`${ownerId}/${objectName}`);
  if (error) throw error;
  if (!(data instanceof Blob)) throw new Error(`无法读取云端附件：${objectName}`);
  return data;
}

function collectMediaNameHints(state: WorkspaceV5): Map<string, string> {
  const hints = new Map<string, string>();
  const tagPattern = /<(img|a)\b[^>]*>/gi;
  const attrPattern = /([a-zA-Z_:][a-zA-Z0-9:._-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  for (const note of state.notes) {
    for (const match of String(note.content || '').matchAll(tagPattern)) {
      const tag = match[1].toLowerCase();
      const attrs: Record<string, string> = {};
      for (const attribute of match[0].matchAll(attrPattern)) {
        attrs[attribute[1].toLowerCase()] = attribute[2] ?? attribute[3] ?? attribute[4] ?? '';
      }
      if (tag === 'a' && (!String(attrs.class || '').split(/\s+/).includes('rich-attachment') || !Object.hasOwn(attrs, 'download'))) continue;
      const reference = String(attrs['data-media-ref'] || attrs['data-storage-ref'] || (tag === 'img' ? attrs.src : attrs.href) || '').trim();
      if (!reference || !isKnowledgeMediaReference(reference) && !DATA_REFERENCE.test(reference)) continue;
      const name = tag === 'a' ? (attrs.download || attrs.title || '') : (attrs.alt || attrs.title || '');
      if (name && !hints.has(reference)) hints.set(reference, safeBackupFileName(name, 'attachment.bin'));
    }
  }
  return hints;
}

async function assertWorkspaceFingerprint(expected: string | null): Promise<void> {
  const row = await getWorkspaceRow();
  const matches = expected === null ? !row : Boolean(row && row.fingerprint === expected);
  if (!matches) {
    throw new Error('备份准备期间工作区已发生变化。为避免导出不一致的附件和正文快照，本次操作已取消，请重新尝试。');
  }
}

/** Create the V21.2.10-compatible, no-compression ZIP32 full-workspace archive. */
export async function createWorkspaceZipBackup(
  state: WorkspaceV5,
  onProgress?: ProgressListener,
): Promise<Blob> {
  const archive = getArchive();
  const snapshot = normalizeWorkspace(state, { strict: true }) as WorkspaceV5;
  const expectedFingerprint = workspaceFingerprint(snapshot);
  await assertWorkspaceFingerprint(expectedFingerprint);
  const references = collectWorkspaceBackupMediaReferences(snapshot);
  if (references.length > MAX_BACKUP_MEDIA_ITEMS) throw new Error('附件数量超过完整备份安全上限。');
  const nameHints = collectMediaNameHints(snapshot);
  const localReferences = references.filter((reference) => reference.startsWith('indexeddb-media://'));
  const localMetadata = new Map<string, { name: string; type: string }>();
  if (localReferences.length) {
    const mediaStore = getLocalMediaStore();
    const records = await mediaStore.list();
    for (const record of records) localMetadata.set(record.reference, { name: record.name, type: record.type });
  }

  const files: Array<{ name: string; data: Blob | string }> = [];
  const mediaManifest: Array<{ reference: string; archivePath: string; name: string; type: string; size: number }> = [];
  let totalBytes = 0;
  for (let index = 0; index < references.length; index += 1) {
    const reference = references[index];
    report(onProgress, { phase: 'collecting', completed: index, total: references.length, message: `正在读取附件 ${index + 1}/${references.length}…` });
    let blob: Blob;
    let name = nameHints.get(reference) || '';
    if (reference.startsWith('indexeddb-media://')) {
      const mediaStore = getLocalMediaStore();
      blob = await mediaStore.getBlob(reference);
      const metadata = localMetadata.get(reference);
      name = metadata?.name || name || '本地附件';
    } else if (reference.startsWith('supabase-storage://')) {
      blob = await downloadCloudMedia(reference);
      name = name || cloudReferenceParts(reference).objectName;
    } else if (reference.startsWith('data:')) {
      blob = parseDataUrl(reference);
      const mimeExtension = MIME_EXTENSIONS[blob.type] || 'bin';
      name = name || `legacy-inline.${mimeExtension}`;
    } else {
      throw new Error('发现未知媒体引用，已停止生成不完整备份。');
    }
    if (!(blob instanceof Blob) || blob.size <= 0 || blob.size > MAX_BACKUP_MEDIA_BYTES) {
      throw new Error(`附件为空或超过 50 MiB 单文件上限：${name || reference.slice(0, 80)}`);
    }
    const type = blob.type || localMetadata.get(reference)?.type || 'application/octet-stream';
    totalBytes += blob.size;
    if (totalBytes > MAX_FULL_BACKUP_BYTES) throw new Error('附件总量超过 512 MiB 完整备份上限。');
    const safeName = safeBackupFileName(name, 'attachment.bin');
    const extension = extensionFor(safeName, type);
    const archivePath = `media/${String(index + 1).padStart(6, '0')}.${extension}`;
    files.push({ name: archivePath, data: blob });
    mediaManifest.push({ reference, archivePath, name: safeName, type, size: blob.size });
  }

  const manifest = {
    app: 'zhixing-workspace',
    format: 'zhixing-workspace-full-backup',
    formatVersion: 1,
    workspaceVersion: 5,
    exporterVersion: 'zhixing-workspace-next/0.1.0',
    createdAt: new Date().toISOString(),
    state: snapshot,
    media: mediaManifest,
  };
  files.unshift({ name: 'manifest.json', data: JSON.stringify(manifest, null, 2) });
  report(onProgress, { phase: 'packing', completed: 0, total: files.length, message: '正在生成 ZIP32 归档并计算 CRC32…' });
  const archiveBlob = await archive.createZip(files);
  await assertWorkspaceFingerprint(expectedFingerprint);
  return archiveBlob;
}

/**
 * Read, validate, stage and atomically replace from a full ZIP backup.
 * All binary objects are staged before workspace replacement. If any validation,
 * upload or optimistic-concurrency check fails, only media newly created by this
 * attempt is discarded; reused media is never deleted.
 */
export async function restoreWorkspaceZipBackup(
  file: File,
  expectedFingerprint: string | null,
  commit: CommitRestoredWorkspace,
  onProgress?: ProgressListener,
): Promise<WorkspaceZipRestoreResult> {
  if (!(file instanceof Blob) || file.size <= 0 || file.size > MAX_FULL_BACKUP_BYTES) {
    throw new Error('ZIP 备份为空或超过 512 MiB 安全上限。');
  }
  const archive = getArchive();
  await assertWorkspaceFingerprint(expectedFingerprint);
  report(onProgress, { phase: 'reading', completed: 0, total: 1, message: '正在读取 ZIP 中央目录并验证 CRC32…' });
  const files = await archive.readZip(file);
  const manifestBlob = files.get('manifest.json');
  if (!manifestBlob) throw new Error('完整备份缺少 manifest.json。');
  let manifest: unknown;
  try {
    const text = await manifestBlob.text();
    manifest = JSON.parse(text) as unknown;
  } catch {
    throw new Error('完整备份清单不是有效 UTF-8 JSON。');
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('完整备份清单结构无效。');
  const rawManifest = manifest as { state?: unknown };
  const workspace = normalizeWorkspace(rawManifest.state, { strict: true }) as WorkspaceV5;
  const expectedReferences = collectWorkspaceBackupMediaReferences(workspace);
  const validation = validateFullBackupManifest(manifest, files, expectedReferences);

  const referenceMap = new Map<string, string>();
  const stagedReferences: string[] = [];
  const createdReferences: string[] = [];
  const expectedStamps: Record<string, number | undefined> = {};
  let committed = false;
  let reusedMediaCount = 0;
  try {
    const entries = validation.entries.filter((entry) => entry.restore);
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      report(onProgress, {
        phase: 'staging', completed: index, total: entries.length,
        message: `正在恢复附件 ${index + 1}/${entries.length}…`,
      });
      const safeName = safeBackupFileName(entry.name, '附件');
      const mime = String(entry.type || entry.blob.type || 'application/octet-stream').toLowerCase().split(';')[0].trim();
      const uploadFile = new File([entry.blob], safeName, { type: mime });
      const kind = mime.startsWith('image/') ? 'image' : 'attachment';
      const uploaded = await uploadKnowledgeMedia(uploadFile, kind);
      referenceMap.set(entry.reference, uploaded.reference);
      stagedReferences.push(uploaded.reference);
      if (uploaded.newlyCreated) {
        createdReferences.push(uploaded.reference);
        expectedStamps[uploaded.reference] = uploaded.lastReferencedAt;
      } else {
        reusedMediaCount++;
      }
    }

    const rewritten = rewriteWorkspaceBackupMediaReferences(workspace, referenceMap);
    const restoredState = normalizeWorkspace(rewritten, { strict: true }) as WorkspaceV5;
    await assertWorkspaceFingerprint(expectedFingerprint);
    report(onProgress, { phase: 'committing', completed: 0, total: 1, message: '附件已准备完成，正在保存工作区和恢复快照…' });
    await commit(restoredState, expectedFingerprint);
    committed = true;
    releaseKnowledgeMediaLeases(stagedReferences);
    return {
      mediaCount: entries.length,
      mediaBytes: entries.reduce((total, entry) => total + entry.size, 0),
      noteCount: restoredState.notes.length,
      reusedMediaCount,
      skippedUnreferencedCount: validation.skippedUnreferencedCount,
    };
  } finally {
    if (!committed && createdReferences.length) {
      try { await discardKnowledgeMediaReferences(createdReferences, expectedStamps); }
      catch (cause) { console.error('[ZhixingBackup] Rollback could not discard every newly staged media object.', cause); }
    }
    releaseKnowledgeMediaLeases(stagedReferences);
  }
}
