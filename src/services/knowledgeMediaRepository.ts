import { getSupabaseClient } from '../infrastructure/supabase/client';
import { collectAdditionalProtectedMediaReferences } from './mediaReferenceSafety';
import { collectKnowledgeMediaReferences, MAX_KNOWLEDGE_MEDIA_BYTES, isKnowledgeMediaReference } from '../domain/knowledge/knowledge-utils.mjs';
import { LEGACY_STORAGE_KEY } from '../domain/workspace/workspace-normalizer.mjs';
import { getWorkspaceRow } from '../infrastructure/db/workspaceRepository';
import { getLocalMediaStore } from '../infrastructure/media/legacyMediaStore';

const BUCKET = 'knowledge-media';
const SIGNED_URL_TTL_SECONDS = 60 * 60;
const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();
const LOCAL_LEASE_PREFIX = 'embedded-lab-media-lease-v1:';
const LOCAL_LEASE_TTL_MS = 24 * 60 * 60 * 1000;
const LOCAL_LEASE_OWNER = `vue-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const activeLocalLeases = new Set<string>();
let localLeaseTimer: ReturnType<typeof setInterval> | null = null;

function refreshLocalMediaLease(): void {
  try {
    const key = `${LOCAL_LEASE_PREFIX}${LOCAL_LEASE_OWNER}`;
    if (activeLocalLeases.size) {
      localStorage.setItem(key, JSON.stringify({ expiresAt: Date.now() + LOCAL_LEASE_TTL_MS, references: [...activeLocalLeases] }));
      if (!localLeaseTimer) localLeaseTimer = setInterval(refreshLocalMediaLease, 120_000);
    } else {
      localStorage.removeItem(key);
      if (localLeaseTimer) clearInterval(localLeaseTimer);
      localLeaseTimer = null;
    }
  } catch { /* The persisted workspace remains the source of truth. */ }
}

export function releaseKnowledgeMediaLeases(references: string[]): void {
  references.filter(isKnowledgeMediaReference).forEach((reference) => activeLocalLeases.delete(reference));
  refreshLocalMediaLease();
}

export function leaseKnowledgeMediaReferences(references: string[]): void {
  references.filter(isKnowledgeMediaReference).forEach((reference) => activeLocalLeases.add(reference));
  refreshLocalMediaLease();
}

function leaseLocalMedia(reference: string): void {
  if (reference.startsWith('indexeddb-media://')) leaseKnowledgeMediaReferences([reference]);
}

async function collectLiveMediaReferences(): Promise<Set<string>> {
  const live = new Set<string>();
  const row = await getWorkspaceRow();
  if (row) row.state.notes.forEach((note) => collectKnowledgeMediaReferences(note.content).forEach((reference) => live.add(reference)));
  const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
  if (raw) {
    const state = JSON.parse(raw) as { notes?: Array<{ content?: string }> };
    if (Array.isArray(state.notes)) state.notes.forEach((note) => collectKnowledgeMediaReferences(String(note?.content || '')).forEach((reference) => live.add(reference)));
  }
  const undo = sessionStorage.getItem('zhixing-workspace-next.knowledge-delete-undo.v1');
  if (undo) {
    const entries = JSON.parse(undo) as Array<{ note?: { content?: string } }>;
    if (Array.isArray(entries)) entries.forEach((entry) => collectKnowledgeMediaReferences(String(entry?.note?.content || '')).forEach((reference) => live.add(reference)));
  }
  // Recovery snapshots, the remote workspace and active editor drafts are
  // additional ownership roots; any unreadable source aborts cleanup safely.
  (await collectAdditionalProtectedMediaReferences()).forEach((reference) => live.add(reference));
  const now = Date.now();
  for (let index = localStorage.length - 1; index >= 0; index -= 1) {
    const key = localStorage.key(index);
    if (!key?.startsWith(LOCAL_LEASE_PREFIX)) continue;
    const lease = JSON.parse(localStorage.getItem(key) || 'null') as { expiresAt?: number; references?: string[] } | null;
    if (!lease || Number(lease.expiresAt) <= now) { localStorage.removeItem(key); continue; }
    (Array.isArray(lease.references) ? lease.references : []).forEach((reference) => { if (isKnowledgeMediaReference(reference)) live.add(reference); });
  }
  return live;
}

function isStillReferencedInLegacyMirror(reference: string): boolean {
  try {
    const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (raw) {
      const state = JSON.parse(raw) as { notes?: Array<{ content?: string }> };
      if (Array.isArray(state.notes) && state.notes.some((note) => collectKnowledgeMediaReferences(String(note?.content || '')).includes(reference))) return true;
    }
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index);
      if (!key?.startsWith(LOCAL_LEASE_PREFIX)) continue;
      const lease = JSON.parse(localStorage.getItem(key) || 'null') as { expiresAt?: number; references?: string[] } | null;
      if (lease && Number(lease.expiresAt) > Date.now() && Array.isArray(lease.references) && lease.references.includes(reference)) return true;
    }
    return false;
  } catch { return true; }
}

const IMAGE_MIMES = new Set([
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp',
]);
const ATTACHMENT_MIMES = new Set([
  'application/pdf', 'text/plain', 'text/csv', 'text/markdown', 'application/json',
  'application/zip', 'application/x-zip-compressed', 'application/x-zip', 'multipart/x-zip',
  'application/gzip', 'application/octet-stream',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
  ...IMAGE_MIMES,
]);
const MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', bmp: 'image/bmp', pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv',
  md: 'text/markdown', markdown: 'text/markdown', json: 'application/json', zip: 'application/zip',
  gz: 'application/gzip', doc: 'application/msword', xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
const CLOUD_REFERENCE = /^supabase-storage:\/\/knowledge-media\/([0-9a-f-]{36})\/([a-z0-9][a-z0-9._-]{0,159})$/i;

function fileExtension(fileName: string): string {
  return String(fileName || '').toLowerCase().match(/\.([a-z0-9]{1,10})$/)?.[1] || '';
}

function safeStorageExtension(file: File, mime: string): string {
  const extension = fileExtension(file.name);
  if (extension && MIME_BY_EXTENSION[extension] === mime) return extension;
  const fallback = Object.entries(MIME_BY_EXTENSION).find(([, value]) => value === mime)?.[0];
  return fallback || 'bin';
}

function normalizeMime(file: File, kind: 'image' | 'attachment'): string {
  const browserMime = String(file.type || '').toLowerCase().split(';')[0].trim();
  const extensionMime = MIME_BY_EXTENSION[fileExtension(file.name)] || '';
  const mime = browserMime || extensionMime || 'application/octet-stream';
  if (kind === 'image' && !IMAGE_MIMES.has(mime)) {
    throw new Error('图片只支持 PNG、JPEG、GIF、WebP、AVIF 或 BMP；SVG 等可执行内容不能作为图片内嵌。');
  }
  if (kind === 'attachment' && !ATTACHMENT_MIMES.has(mime)) {
    throw new Error('附件类型不受支持。支持 PDF、文本、CSV、Markdown、JSON、ZIP、Office 文档和常见位图。');
  }
  return mime;
}

function createUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  throw new Error('当前浏览器无法生成安全附件标识，请升级浏览器后重试。');
}

export interface UploadedKnowledgeMedia {
  reference: string;
  mime: string;
  name: string;
  size: number;
  newlyCreated: boolean;
  lastReferencedAt?: number;
}

export async function uploadKnowledgeMedia(file: File, kind: 'image' | 'attachment'): Promise<UploadedKnowledgeMedia> {
  if (!(file instanceof Blob)) throw new Error('请选择一个有效文件。');
  if (file.size <= 0) throw new Error('空文件不能插入知识卡片。');
  if (file.size > MAX_KNOWLEDGE_MEDIA_BYTES) {
    throw new Error(`文件超过 50 MiB 限制（当前 ${(file.size / 1024 / 1024).toFixed(1)} MiB）。请压缩或拆分后重试。`);
  }
  const mime = normalizeMime(file as File, kind);
  const name = String((file as File).name || '附件').replace(/[\\/:*?"<>|]/g, '_').slice(0, 180) || '附件';
  const client = await getSupabaseClient();
  if (client) {
    const { data, error } = await client.auth.getUser();
    if (error) throw error;
    if (data.user) {
      const path = `${data.user.id}/${createUuid()}.${safeStorageExtension(file as File, mime)}`;
      const { error: uploadError } = await client.storage.from(BUCKET).upload(path, file, {
        cacheControl: '3600', upsert: false, contentType: mime,
      });
      // A signed-in upload failure is surfaced. Silently falling back to local
      // storage would create a mixed workspace whose cloud copy cannot resolve.
      if (uploadError) throw uploadError;
      const reference = `supabase-storage://${BUCKET}/${path}`;
      leaseKnowledgeMediaReferences([reference]);
      return { reference, mime, name, size: file.size, newlyCreated: true };
    }
  }
  const store = getLocalMediaStore();
  if (typeof store.putManyDeduplicated === 'function') {
    const result = await store.putManyDeduplicated([{ blob: file, name, mime, type: mime }]);
    const reference = result.references[0];
    if (!reference) throw new Error('本地附件存储未返回有效引用。');
    leaseLocalMedia(reference);
    let lastReferencedAt: number | undefined;
    try { lastReferencedAt = (await store.list()).find((entry) => entry.reference === reference)?.lastReferencedAt; }
    catch { /* Unknown timestamps make deletion conservative and will be skipped. */ }
    return { reference, mime, name, size: file.size, newlyCreated: result.createdReferences.includes(reference), lastReferencedAt };
  }
  // Compatibility fallback for older media-store builds. It is intentionally
  // marked as reused so cancellation can never delete a potentially shared blob.
  const reference = await store.put(file, { name, mime });
  leaseLocalMedia(reference);
  return { reference, mime, name, size: file.size, newlyCreated: false };
}

export async function resolveKnowledgeMediaReference(reference: string, downloadName?: string): Promise<string> {
  if (/^https?:\/\//i.test(reference)) {
    const url = new URL(reference);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  }
  const dataUrl = /^data:(?:image\/(?:png|jpeg|gif|webp|avif|bmp)|application\/(?:pdf|zip|x-zip-compressed|x-zip|gzip|octet-stream|json|msword|vnd\.ms-excel|vnd\.ms-powerpoint|vnd\.openxmlformats-officedocument\.[a-z0-9.+-]+)|text\/(?:plain|csv|markdown));base64,[a-z0-9+/=]+$/i;
  if (dataUrl.test(reference)) return reference;
  if (!isKnowledgeMediaReference(reference)) throw new Error('知识卡片媒体引用格式无效。');
  if (reference.startsWith('indexeddb-media://')) {
    return getLocalMediaStore().getObjectUrl(reference);
  }
  const match = CLOUD_REFERENCE.exec(reference);
  if (!match) throw new Error('云端附件引用格式无效。');
  const [, ownerId, objectName] = match;
  const client = await getSupabaseClient();
  if (!client) throw new Error('尚未配置 Supabase，无法读取云端附件。');
  const { data: userData, error: userError } = await client.auth.getUser();
  if (userError) throw userError;
  if (!userData.user || userData.user.id !== ownerId) throw new Error('当前登录用户无权访问此附件。');
  const cacheKey = `${reference}|${downloadName || ''}`;
  const cached = signedUrlCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 30_000) return cached.url;
  const path = `${ownerId}/${objectName}`;
  const { data, error } = await client.storage.from(BUCKET).createSignedUrl(path, SIGNED_URL_TTL_SECONDS, downloadName ? { download: downloadName } : undefined);
  if (error) throw error;
  if (!data?.signedUrl) throw new Error('Supabase Storage 未返回有效的签名链接。');
  signedUrlCache.set(cacheKey, { url: data.signedUrl, expiresAt: Date.now() + SIGNED_URL_TTL_SECONDS * 1000 });
  return data.signedUrl;
}

export async function downloadKnowledgeMedia(reference: string, fileName: string): Promise<void> {
  const safeName = String(fileName || '附件').replace(/[\\/:*?"<>|]/g, '_').slice(0, 180) || '附件';
  const url = await resolveKnowledgeMediaReference(reference, safeName);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeName;
  anchor.rel = 'noopener noreferrer';
  anchor.target = '_blank';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export function clearKnowledgeSignedUrlCache(): void {
  signedUrlCache.clear();
}


/** Remove only objects created by the current unsaved editing session. */
export async function discardKnowledgeMediaReferences(references: string[], expectedStamps: Record<string, number | undefined> = {}): Promise<void> {
  const unique = [...new Set(references.filter(isKnowledgeMediaReference))];
  if (!unique.length) return;
  const local = unique.filter((reference) => reference.startsWith('indexeddb-media://'));
  const cloud = unique.filter((reference) => reference.startsWith('supabase-storage://'));
  releaseKnowledgeMediaLeases(unique);
  const live = await collectLiveMediaReferences();
  if (local.length) {
    const store = getLocalMediaStore();
    if (store.deleteManyIf) {
      const safe = local.filter((reference) => !live.has(reference) && Number.isFinite(Number(expectedStamps[reference])));
      if (safe.length) await store.deleteManyIf(safe, (reference, record) =>
        !live.has(reference)
        && !isStillReferencedInLegacyMirror(reference)
        && Number(record?.lastReferencedAt) === Number(expectedStamps[reference]));
    }
  }
  if (cloud.length) {
    const client = await getSupabaseClient();
    if (!client) throw new Error('无法清理尚未保存的云端附件：Supabase 尚未配置。');
    const { data: userData, error: userError } = await client.auth.getUser();
    if (userError) throw userError;
    const paths: string[] = [];
    for (const reference of cloud) {
      if (live.has(reference)) continue;
      const match = CLOUD_REFERENCE.exec(reference);
      if (!match || !userData.user || userData.user.id !== match[1]) {
        throw new Error('当前用户无权清理该云端附件，已停止删除。');
      }
      paths.push(`${match[1]}/${match[2]}`);
    }
    if (paths.length) {
      const { error } = await client.storage.from(BUCKET).remove(paths);
      if (error) throw error;
    }
  }
}
