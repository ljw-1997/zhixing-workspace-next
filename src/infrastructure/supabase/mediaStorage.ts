import type { SupabaseClient } from '@supabase/supabase-js';
import {
  areMediaBlobsEqual,
  assertPrivateMediaBlob,
  buildPrivateMediaObjectPath,
  createPrivateMediaReference,
  isMediaUuid,
  normalizePrivateMediaMime,
  parsePrivateMediaReference,
  PRIVATE_MEDIA_BUCKET,
} from '../../domain/media/private-media-utils.mjs';
import { getSupabaseClient } from './client';

export interface PrivateMediaUploadOptions {
  name?: string;
  mime?: string;
  /** Stable UUID used by local-to-cloud migration retries. */
  stableObjectId?: string;
  /** Expected owner; mismatch with the authenticated user is always rejected. */
  ownerId?: string;
}

export interface PrivateMediaUploadResult {
  reference: string;
  ownerId: string;
  path: string;
  name: string;
  mime: string;
  size: number;
  newlyCreated: boolean;
}

export interface PrivateMediaDownloadResult {
  blob: Blob;
  name: string;
  type: string;
  size: number;
}

export interface PrivateMediaSignedUrlOptions {
  downloadName?: string;
  expiresInSeconds?: number;
}

interface AuthenticatedStorageContext {
  client: SupabaseClient;
  ownerId: string;
}

const SUPPORTED_MIMES = new Set([
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp',
  'application/pdf', 'text/plain', 'text/csv', 'text/markdown', 'application/json',
  'application/zip', 'application/x-zip-compressed', 'application/x-zip',
  'multipart/x-zip', 'application/gzip', 'application/octet-stream',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
]);

function safeName(value: unknown): string {
  return String(value || 'attachment.bin')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[\u0000-\u001f\u007f]/g, '_')
    .slice(0, 180) || 'attachment.bin';
}

function toError(value: unknown, fallback: string): Error {
  if (value instanceof Error) return value;
  const message = value && typeof value === 'object' && 'message' in value
    ? String((value as { message?: unknown }).message || '')
    : String(value || '');
  return new Error(message || fallback);
}

async function getAuthenticatedStorageContext(expectedOwnerId?: string): Promise<AuthenticatedStorageContext> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('尚未配置 Supabase。');
  if (!client.storage || typeof client.storage.from !== 'function') {
    throw new Error('当前 Supabase SDK 未提供 Storage API。');
  }
  const { data, error } = await client.auth.getUser();
  if (error) throw error;
  if (!data.user || !isMediaUuid(data.user.id)) throw new Error('请先登录有效的 Supabase 账号。');
  const ownerId = data.user.id.toLowerCase();
  if (expectedOwnerId && ownerId !== expectedOwnerId.toLowerCase()) {
    throw new Error('当前登录账号与媒体所有者不一致，已拒绝访问。');
  }
  return { client, ownerId };
}

async function verifyExistingUpload(
  client: SupabaseClient,
  ownerId: string,
  objectName: string,
  expectedBlob: Blob,
  originalError: Error,
): Promise<boolean> {
  const { data: entries, error: listError } = await client.storage.from(PRIVATE_MEDIA_BUCKET).list(ownerId, {
    limit: 100,
    offset: 0,
    search: objectName,
  });
  if (listError) {
    throw new Error('Storage 上传结果未确认，且无法核验确定性对象路径：' + listError.message
      + '；原始上传错误：' + originalError.message);
  }
  const exists = Array.isArray(entries)
    && entries.some((entry) => entry && entry.name === objectName && entry.id !== null);
  if (!exists) throw originalError;

  const path = ownerId + '/' + objectName;
  const { data: existingBlob, error: downloadError } = await client.storage.from(PRIVATE_MEDIA_BUCKET).download(path);
  if (downloadError) {
    throw new Error('Storage 中检测到同名对象，但无法下载核验二进制：' + downloadError.message);
  }
  if (!(existingBlob instanceof Blob)
    || !(await areMediaBlobsEqual(expectedBlob, existingBlob))) {
    throw new Error('Storage 中已存在同名附件，但二进制内容不一致；为防止错误复用，已停止媒体同步。');
  }
  return true;
}

/**
 * Upload one private media object under the authenticated user's UUID folder.
 * A stableObjectId makes retries idempotent: an existing path is reused only
 * after downloading and comparing the actual bytes. No overwrite is performed.
 */
export async function uploadPrivateMediaObject(
  blob: Blob,
  options: PrivateMediaUploadOptions = {},
): Promise<PrivateMediaUploadResult> {
  assertPrivateMediaBlob(blob);
  const { client, ownerId } = await getAuthenticatedStorageContext(options.ownerId);
  const mime = normalizePrivateMediaMime(options.mime || blob.type || 'application/octet-stream');
  if (!SUPPORTED_MIMES.has(mime)) {
    throw new Error('附件 MIME 类型不受支持；SVG、HTML 等可执行内容不能上传到知识媒体库。');
  }
  const name = safeName(options.name);
  const stableObjectId = options.stableObjectId || crypto.randomUUID();
  if (!isMediaUuid(stableObjectId)) throw new Error('媒体迁移 ID 无效，已拒绝上传。');
  const path = buildPrivateMediaObjectPath(ownerId, stableObjectId, mime, name);
  const objectName = path.slice(path.lastIndexOf('/') + 1);
  const reference = createPrivateMediaReference(ownerId, objectName);

  try {
    const { data, error } = await client.storage.from(PRIVATE_MEDIA_BUCKET).upload(path, blob, {
      cacheControl: '3600',
      upsert: false,
      contentType: mime,
    });
    if (!error) {
      return {
        reference: data?.path ? createPrivateMediaReference(ownerId, data.path.slice(data.path.lastIndexOf('/') + 1)) : reference,
        ownerId,
        path: data?.path || path,
        name,
        mime,
        size: blob.size,
        newlyCreated: true,
      };
    }
    const reused = await verifyExistingUpload(client, ownerId, objectName, blob, toError(error, 'Supabase Storage 上传失败。'));
    return { reference, ownerId, path, name, mime, size: blob.size, newlyCreated: !reused };
  } catch (cause) {
    // Network failures can occur after Storage accepted the upload. Verify the
    // deterministic candidate before reporting failure, without ever overwriting.
    if (cause instanceof Error && /二进制内容不一致|无法核验二进制|无法下载核验/.test(cause.message)) throw cause;
    const uploadError = toError(cause, 'Supabase Storage 上传失败。');
    const reused = await verifyExistingUpload(client, ownerId, objectName, blob, uploadError);
    return { reference, ownerId, path, name, mime, size: blob.size, newlyCreated: !reused };
  }
}

export async function downloadPrivateMediaObject(reference: string): Promise<PrivateMediaDownloadResult> {
  const parsed = parsePrivateMediaReference(reference);
  if (!parsed) throw new Error('云端附件引用格式无效。');
  const { client, ownerId } = await getAuthenticatedStorageContext(parsed.ownerId);
  const { data, error } = await client.storage.from(PRIVATE_MEDIA_BUCKET).download(parsed.path);
  if (error) throw error;
  if (!(data instanceof Blob) || data.size <= 0) throw new Error('Supabase Storage 未返回有效附件二进制。');
  return {
    blob: data,
    name: parsed.objectName,
    type: data.type || 'application/octet-stream',
    size: data.size,
  };
}

export async function createPrivateMediaSignedUrl(
  reference: string,
  options: PrivateMediaSignedUrlOptions = {},
): Promise<string> {
  const parsed = parsePrivateMediaReference(reference);
  if (!parsed) throw new Error('云端附件引用格式无效。');
  const { client } = await getAuthenticatedStorageContext(parsed.ownerId);
  const expiresIn = Math.max(60, Math.min(60 * 60, Math.floor(Number(options.expiresInSeconds) || 900)));
  const downloadName = options.downloadName
    ? safeName(options.downloadName)
    : undefined;
  const { data, error } = await client.storage.from(PRIVATE_MEDIA_BUCKET).createSignedUrl(
    parsed.path,
    expiresIn,
    downloadName ? { download: downloadName } : undefined,
  );
  if (error) throw error;
  if (!data?.signedUrl) throw new Error('Supabase Storage 未返回有效的签名 URL。');
  return data.signedUrl;
}
