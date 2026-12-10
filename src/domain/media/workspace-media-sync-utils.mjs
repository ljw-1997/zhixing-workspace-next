import {
  MAX_PRIVATE_MEDIA_BYTES,
  normalizePrivateMediaMime,
} from './private-media-utils.mjs';

const DATA_MEDIA_RE = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([a-z0-9+/]+={0,2})$/i;
const ZIP_ALIASES = new Set([
  'application/x-zip-compressed',
  'application/x-zip',
  'multipart/x-zip',
]);

export const MAX_WORKSPACE_MEDIA_CONCURRENCY = 2;

export function normalizeLegacyWorkspaceMediaMime(value) {
  const mime = normalizePrivateMediaMime(value);
  return ZIP_ALIASES.has(mime) ? 'application/zip' : mime;
}

export function getWorkspaceMediaDataMime(reference) {
  if (typeof reference !== 'string') throw new Error('内嵌媒体引用不是文本。');
  const match = DATA_MEDIA_RE.exec(reference);
  if (!match) throw new Error('发现无法识别的旧版 Base64 附件；为防止数据丢失，已停止云端写入。');
  return normalizeLegacyWorkspaceMediaMime(match[1]);
}

export function parseWorkspaceMediaDataUrl(reference, maxBytes = MAX_PRIVATE_MEDIA_BYTES) {
  if (typeof reference !== 'string') throw new Error('内嵌媒体引用不是文本。');
  const match = DATA_MEDIA_RE.exec(reference);
  if (!match) throw new Error('发现无法识别的旧版 Base64 附件；为防止数据丢失，已停止云端写入。');
  const mime = getWorkspaceMediaDataMime(reference);
  const encoded = match[2];
  // Reject obviously oversized Base64 payloads before allocating the decoded copy.
  if (encoded.length > Math.ceil(maxBytes * 4 / 3) + 8) {
    throw new Error('内嵌附件超过 50 MiB 单文件上限。');
  }
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const blob = new Blob([bytes], { type: mime });
  if (blob.size <= 0 || blob.size > maxBytes) {
    throw new Error('内嵌附件为空或超过 50 MiB 单文件上限。');
  }
  return { blob, mime };
}

/**
 * Run a bounded number of asynchronous workers. On the first failure no new
 * items are claimed, while already-started workers are allowed to settle.
 */
export async function runBoundedConcurrent(items, worker, concurrency = MAX_WORKSPACE_MEDIA_CONCURRENCY) {
  if (!Array.isArray(items) || typeof worker !== 'function') {
    throw new TypeError('媒体并发任务参数无效。');
  }
  if (!items.length) return [];
  const limit = Math.max(1, Math.min(MAX_WORKSPACE_MEDIA_CONCURRENCY, Math.floor(Number(concurrency) || 1)));
  const results = new Array(items.length);
  let nextIndex = 0;
  let firstError = null;

  async function runWorker() {
    while (!firstError) {
      const index = nextIndex++;
      if (index >= items.length) return;
      try {
        results[index] = await worker(items[index], index);
      } catch (error) {
        if (!firstError) firstError = error;
        return;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => runWorker()));
  if (firstError) throw firstError;
  return results;
}
