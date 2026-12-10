export const PRIVATE_MEDIA_BUCKET = 'knowledge-media';
export const MAX_PRIVATE_MEDIA_BYTES = 50 * 1024 * 1024;

const UUID_SOURCE = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const UUID_RE = new RegExp('^' + UUID_SOURCE + '$', 'i');
const LOCAL_REFERENCE_RE = new RegExp('^indexeddb-media://(' + UUID_SOURCE + ')$', 'i');
const CLOUD_REFERENCE_RE = new RegExp('^supabase-storage://' + PRIVATE_MEDIA_BUCKET + '/(' + UUID_SOURCE + ')/([a-z0-9][a-z0-9._-]{0,159})$', 'i');

const EXTENSION_TO_MIME = Object.freeze({
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp',
  pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv', md: 'text/markdown',
  markdown: 'text/markdown', json: 'application/json', zip: 'application/zip',
  gz: 'application/gzip', doc: 'application/msword', xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
});
const MIME_TO_EXTENSION = Object.freeze({
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
  'image/avif': 'avif', 'image/bmp': 'bmp', 'application/pdf': 'pdf',
  'text/plain': 'txt', 'text/csv': 'csv', 'text/markdown': 'md',
  'application/json': 'json', 'application/zip': 'zip', 'application/gzip': 'gz',
  'application/msword': 'doc', 'application/vnd.ms-excel': 'xls',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
});

const SUPPORTED_MIME_SET = new Set([
  ...Object.keys(MIME_TO_EXTENSION),
  'application/x-zip-compressed', 'application/x-zip', 'multipart/x-zip',
]);


export function isMediaUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

export function getStableLocalMediaId(reference) {
  if (typeof reference !== 'string') return null;
  const match = LOCAL_REFERENCE_RE.exec(reference);
  return match ? match[1].toLowerCase() : null;
}

export function parsePrivateMediaReference(reference) {
  if (typeof reference !== 'string') return null;
  const match = CLOUD_REFERENCE_RE.exec(reference);
  if (!match) return null;
  return {
    ownerId: match[1].toLowerCase(),
    objectName: match[2],
    path: match[1].toLowerCase() + '/' + match[2],
    reference: 'supabase-storage://' + PRIVATE_MEDIA_BUCKET + '/' + match[1].toLowerCase() + '/' + match[2],
  };
}

export function normalizePrivateMediaMime(value, fallback = 'application/octet-stream') {
  const mime = String(value || fallback).toLowerCase().split(';')[0].trim();
  if (!mime || mime.length > 160 || /[\u0000-\u001f\u007f]/.test(mime) || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mime)) {
    throw new Error('附件 MIME 类型无效。');
  }
  return mime;
}

export function isSupportedPrivateMediaMime(value) {
  try { return SUPPORTED_MIME_SET.has(normalizePrivateMediaMime(value)); }
  catch { return false; }
}

export function getPrivateMediaExtension(mimeValue, fileName = '') {
  const mime = normalizePrivateMediaMime(mimeValue);
  // Preserve V21.2.10's canonical extension mapping for MIME types it knows
  // (for example, image/jpeg always maps to .jpg, regardless of a .jpeg name).
  const canonical = MIME_TO_EXTENSION[mime];
  if (canonical) return canonical;
  const extension = String(fileName || '').toLowerCase().match(/\.([a-z0-9]{1,10})$/)?.[1] || '';
  return extension || 'bin';
}

export function buildPrivateMediaObjectPath(ownerId, objectId, mime, fileName = '') {
  if (!isMediaUuid(ownerId) || !isMediaUuid(objectId)) {
    throw new Error('媒体对象必须使用有效的用户 UUID 和对象 UUID。');
  }
  const extension = getPrivateMediaExtension(mime, fileName);
  if (!/^[a-z0-9]{1,10}$/.test(extension)) throw new Error('附件扩展名无效。');
  return ownerId.toLowerCase() + '/' + objectId.toLowerCase() + '.' + extension;
}

export function createPrivateMediaReference(ownerId, objectName) {
  if (!isMediaUuid(ownerId)
    || typeof objectName !== 'string'
    || !/^[a-z0-9][a-z0-9._-]{0,159}$/i.test(objectName)
    || objectName === '.' || objectName === '..') {
    throw new Error('无法生成安全的私有附件引用。');
  }
  return 'supabase-storage://' + PRIVATE_MEDIA_BUCKET + '/' + ownerId.toLowerCase() + '/' + objectName;
}

export function assertPrivateMediaBlob(blob, maxBytes = MAX_PRIVATE_MEDIA_BYTES) {
  if (!blob || typeof blob.size !== 'number' || typeof blob.slice !== 'function') {
    throw new TypeError('附件二进制无效。');
  }
  if (!Number.isSafeInteger(blob.size) || blob.size <= 0) {
    throw new Error('空附件或附件大小无效。');
  }
  if (blob.size > maxBytes) {
    throw new Error('附件超过 ' + Math.floor(maxBytes / 1024 / 1024) + ' MiB 单文件上限。');
  }
  return blob;
}

/** Compare without materializing either complete file in memory. */
export async function areMediaBlobsEqual(left, right, chunkBytes = 1024 * 1024) {
  if (!left || !right || typeof left.slice !== 'function' || typeof right.slice !== 'function') return false;
  if (left.size !== right.size) return false;
  const chunkSize = Math.max(1, Math.min(8 * 1024 * 1024, Math.floor(Number(chunkBytes) || 1024 * 1024)));
  for (let offset = 0; offset < left.size; offset += chunkSize) {
    const [leftBuffer, rightBuffer] = await Promise.all([
      left.slice(offset, Math.min(left.size, offset + chunkSize)).arrayBuffer(),
      right.slice(offset, Math.min(right.size, offset + chunkSize)).arrayBuffer(),
    ]);
    const a = new Uint8Array(leftBuffer);
    const b = new Uint8Array(rightBuffer);
    if (a.length !== b.length) return false;
    for (let index = 0; index < a.length; index += 1) {
      if (a[index] !== b[index]) return false;
    }
  }
  return true;
}
