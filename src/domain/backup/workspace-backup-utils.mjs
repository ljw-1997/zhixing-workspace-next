import { isKnowledgeMediaReference } from '../knowledge/knowledge-utils.mjs';

export const FULL_BACKUP_FORMAT = 'zhixing-workspace-full-backup';
export const FULL_BACKUP_FORMAT_VERSION = 1;
export const MAX_FULL_BACKUP_BYTES = 512 * 1024 * 1024;
export const MAX_BACKUP_MEDIA_BYTES = 50 * 1024 * 1024;
export const MAX_BACKUP_MEDIA_ITEMS = 9999;
export const MAX_BACKUP_MANIFEST_BYTES = 128 * 1024 * 1024;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const LOCAL_MEDIA = new RegExp(`^indexeddb-media://${UUID}$`, 'i');
const CLOUD_MEDIA = new RegExp(`^supabase-storage://knowledge-media/${UUID}/[a-z0-9][a-z0-9._-]{0,159}$`, 'i');
const DATA_MEDIA = /^data:(image\/(?:png|jpeg|gif|webp|avif|bmp)|application\/(?:pdf|zip|x-zip-compressed|x-zip|gzip|octet-stream|json|msword|vnd\.ms-excel|vnd\.ms-powerpoint|vnd\.openxmlformats-officedocument\.[a-z0-9.+-]+)|text\/(?:plain|csv|markdown));base64,([a-z0-9+/]+={0,2})$/i;

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function parseAttributes(markup) {
  const attributes = Object.create(null);
  const pattern = /([a-zA-Z_:][a-zA-Z0-9:._-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  for (const match of markup.matchAll(pattern)) {
    attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attributes;
}

function validateMediaReference(reference) {
  if (isKnowledgeMediaReference(reference)) return true;
  if (DATA_MEDIA.test(reference)) return true;
  if (/^(?:indexeddb-media|supabase-storage|data|blob):/i.test(reference)) {
    throw new Error(`备份包含无效或不稳定的媒体引用：${reference.slice(0, 100)}`);
  }
  return false;
}

/**
 * Collect only binary-media nodes from KnowledgeNote HTML. Ordinary links and
 * external HTTPS images are references to remote content, not files owned by
 * the workspace, and therefore are not embedded into the ZIP package.
 */
export function collectWorkspaceBackupMediaReferences(workspace) {
  if (!workspace || typeof workspace !== 'object' || !Array.isArray(workspace.notes)) {
    throw new Error('完整备份工作区缺少有效的知识卡片列表。');
  }
  const references = new Set();
  for (const note of workspace.notes) {
    if (!note || typeof note !== 'object' || typeof note.content !== 'string') {
      throw new Error('知识卡片结构异常，无法安全收集附件引用。');
    }
    const content = note.content;
    const tagPattern = /<(img|a)\b[^>]*>/gi;
    for (const match of content.matchAll(tagPattern)) {
      const tag = match[1].toLowerCase();
      const attributes = parseAttributes(match[0]);
      if (tag === 'a') {
        const classes = String(attributes.class || '').split(/\s+/);
        if (!classes.includes('rich-attachment') || !Object.hasOwn(attributes, 'download')) continue;
      }
      const reference = String(
        attributes['data-media-ref']
        || attributes['data-storage-ref']
        || (tag === 'img' ? attributes.src : attributes.href)
        || '',
      ).trim();
      if (reference && validateMediaReference(reference)) references.add(reference);
    }
  }
  if (references.size > MAX_BACKUP_MEDIA_ITEMS) {
    throw new Error(`附件数量超过完整备份安全上限 ${MAX_BACKUP_MEDIA_ITEMS}。`);
  }
  return [...references];
}

function safeArchivePath(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') || value.startsWith('/') || /^[a-z]:/i.test(value)) {
    throw new Error('备份包包含不安全的文件路径。');
  }
  const segments = value.split('/');
  if (segments.some((part) => !part || part === '.' || part === '..' || /[\u0000-\u001f\u007f]/.test(part))) {
    throw new Error('备份包包含不安全的文件路径。');
  }
  if (segments.length !== 2 || segments[0] !== 'media') {
    throw new Error('备份附件必须位于 media/ 目录下。');
  }
  if (!/^[a-z0-9][a-z0-9._-]{0,100}$/i.test(segments[1])) {
    throw new Error('备份附件文件名格式无效。');
  }
  return value;
}

/**
 * Validate the ZIP manifest against the archive entry map and the actual media
 * references in the V5 workspace. Legacy archives without exporterVersion may
 * contain old false-positive media entries; these are validated but not restored.
 */
export function validateFullBackupManifest(manifest, files, expectedReferences) {
  if (!isPlainObject(manifest)
    || manifest.app !== 'zhixing-workspace'
    || manifest.format !== FULL_BACKUP_FORMAT
    || manifest.formatVersion !== FULL_BACKUP_FORMAT_VERSION
    || manifest.workspaceVersion !== 5
    || !isPlainObject(manifest.state)
    || !Array.isArray(manifest.media)) {
    throw new Error('不支持的知行台完整备份格式或 Workspace 版本。');
  }
  if (!(files instanceof Map) || !files.has('manifest.json')) {
    throw new Error('完整备份缺少 manifest.json 或 ZIP 条目映射无效。');
  }
  const manifestBlob = files.get('manifest.json');
  if (!manifestBlob || !Number.isFinite(Number(manifestBlob.size)) || manifestBlob.size > MAX_BACKUP_MANIFEST_BYTES) {
    throw new Error('完整备份清单超过安全上限或无法读取。');
  }
  if (manifest.media.length > MAX_BACKUP_MEDIA_ITEMS) {
    throw new Error(`备份附件数量超过安全上限 ${MAX_BACKUP_MEDIA_ITEMS}。`);
  }
  const expected = new Set(Array.isArray(expectedReferences) ? expectedReferences : []);
  if (expected.size > MAX_BACKUP_MEDIA_ITEMS) throw new Error('工作区引用的附件数量超过安全上限。');
  const seenReferences = new Set();
  const seenPaths = new Set(['manifest.json']);
  const entries = [];
  let totalBytes = 0;
  const strictMediaManifest = typeof manifest.exporterVersion === 'string' && manifest.exporterVersion.trim().length > 0;

  for (const rawEntry of manifest.media) {
    if (!isPlainObject(rawEntry)
      || typeof rawEntry.reference !== 'string'
      || !rawEntry.reference
      || rawEntry.reference.length > MAX_BACKUP_MANIFEST_BYTES
      || typeof rawEntry.archivePath !== 'string') {
      throw new Error('备份清单中的附件记录无效。');
    }
    if (seenReferences.has(rawEntry.reference)) throw new Error('备份清单包含重复媒体引用。');
    seenReferences.add(rawEntry.reference);
    const referenced = expected.has(rawEntry.reference);
    // Early V21.2.10 archives may have collected false-positive strings from
    // ordinary workspace fields. Preserve their compatibility only when the
    // entry is not referenced by a real image/attachment node; referenced
    // entries must always use a supported stable media URI.
    if (referenced && !validateMediaReference(rawEntry.reference)) {
      throw new Error('备份清单包含不支持的媒体引用协议。');
    }
    if (!referenced && strictMediaManifest && !validateMediaReference(rawEntry.reference)) {
      throw new Error('新版备份清单包含不支持的媒体引用协议。');
    }

    const archivePath = safeArchivePath(rawEntry.archivePath);
    if (seenPaths.has(archivePath)) throw new Error('备份清单包含重复文件路径。');
    seenPaths.add(archivePath);
    const blob = files.get(archivePath);
    if (!blob || !Number.isSafeInteger(Number(rawEntry.size)) || Number(rawEntry.size) !== Number(blob.size)) {
      throw new Error(`附件大小与清单不一致：${String(rawEntry.name || archivePath)}`);
    }
    if (blob.size <= 0 || blob.size > MAX_BACKUP_MEDIA_BYTES) {
      throw new Error(`附件超过单文件 50 MiB 上限或内容为空：${String(rawEntry.name || archivePath)}`);
    }
    if (typeof rawEntry.type !== 'string' || rawEntry.type.length > 160 || /[\u0000-\u001f\u007f]/.test(rawEntry.type)) {
      throw new Error('备份附件 MIME 类型无效。');
    }
    if (typeof rawEntry.name !== 'string' || rawEntry.name.length > 180 || /[\u0000-\u001f\u007f]/.test(rawEntry.name)) {
      throw new Error('备份附件文件名无效。');
    }
    totalBytes += blob.size;
    if (totalBytes > MAX_FULL_BACKUP_BYTES) throw new Error('备份附件总量超过 512 MiB 安全上限。');
    if (!referenced && strictMediaManifest) {
      throw new Error('新版备份清单包含未被知识卡片媒体节点引用的对象，已拒绝导入。');
    }
    entries.push({
      reference: rawEntry.reference,
      archivePath,
      name: rawEntry.name,
      type: rawEntry.type,
      size: blob.size,
      blob,
      restore: referenced,
    });
  }

  for (const reference of expected) {
    if (!seenReferences.has(reference)) {
      throw new Error(`备份清单缺少工作区引用的附件：${reference.slice(0, 100)}`);
    }
  }
  if (seenPaths.size !== files.size) throw new Error('ZIP 包含未在 manifest.json 中声明的额外文件。');

  return {
    entries,
    totalBytes,
    restoreCount: entries.filter((entry) => entry.restore).length,
    skippedUnreferencedCount: entries.filter((entry) => !entry.restore).length,
    strictMediaManifest,
  };
}

/** Replace stable media URI strings in note HTML without reserializing rich HTML. */
export function rewriteWorkspaceBackupMediaReferences(workspace, referenceMap) {
  if (!workspace || typeof workspace !== 'object' || !Array.isArray(workspace.notes)) {
    throw new Error('待恢复工作区结构无效。');
  }
  const output = JSON.parse(JSON.stringify(workspace));
  output.notes = output.notes.map((note) => {
    if (!note || typeof note !== 'object' || typeof note.content !== 'string') {
      throw new Error('待恢复知识卡片正文格式无效。');
    }
    let content = note.content;
    for (const [oldReference, newReference] of referenceMap) {
      if (typeof oldReference !== 'string' || typeof newReference !== 'string' || !validateMediaReference(oldReference) || !isKnowledgeMediaReference(newReference)) {
        throw new Error('媒体引用映射包含无效地址。');
      }
      content = content.split(oldReference).join(newReference);
    }
    return { ...note, content };
  });
  return output;
}

export function safeBackupFileName(value, fallback = 'attachment.bin') {
  const name = String(value || fallback).replace(/[\\/:*?"<>|]/g, '_').replace(/[\u0000-\u001f\u007f]/g, '_').slice(0, 180).trim();
  return name || fallback;
}
