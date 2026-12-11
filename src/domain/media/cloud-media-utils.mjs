export const CLOUD_MEDIA_PAGE_SIZE = 100;
export const MAX_CLOUD_MEDIA_SCAN_OBJECTS = 200_000;
export const MAX_CLOUD_MEDIA_SCAN_ENTRIES = 250_000;
export const MAX_CLOUD_MEDIA_FOLDER_DEPTH = 8;


/**
 * Extract the raw media URL/reference attributes used by supported rich-text
 * nodes, without validating their URI syntax. This lets callers fail closed
 * when a malformed stable reference would otherwise be silently skipped by
 * the stricter workspace collector.
 */
export function collectRichMediaReferenceCandidates(content) {
  const source = String(content || '');
  const references = new Set();
  const tagPattern = /<(img|a)\b[^>]*>/gi;
  for (const match of source.matchAll(tagPattern)) {
    const tag = match[1].toLowerCase();
    const markup = match[0];
    if (tag === 'a' && !/\bclass\s*=\s*(['"])[^'"]*\brich-attachment\b[^'"]*\1/i.test(markup)) continue;
    if (tag === 'a' && !/\bdownload(?:\s|=|>)/i.test(markup)) continue;
    const reference = (markup.match(/\bdata-(?:media|storage)-ref\s*=\s*(['"])(.*?)\1/i)?.[2]
      || markup.match(new RegExp(`\\b${tag === 'img' ? 'src' : 'href'}\\s*=\\s*(['"])(.*?)\\1`, 'i'))?.[2]
      || '').trim();
    if (reference) references.add(reference);
  }
  return [...references];
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isSafeStoragePathSegment(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 255
    && value !== '.'
    && value !== '..'
    && !/[\\/\u0000-\u001f\u007f]/.test(value);
}

/**
 * Accept only a normalized path rooted at the currently authenticated user's
 * UUID folder. This is a client-side guard in addition to Storage RLS.
 */
export function normalizeOwnedStoragePath(ownerId, path) {
  const owner = String(ownerId || '').toLowerCase();
  if (!UUID_PATTERN.test(owner) || typeof path !== 'string') return null;
  const segments = path.split('/');
  if (segments.length < 2 || segments.length > MAX_CLOUD_MEDIA_FOLDER_DEPTH + 2) return null;
  if (segments[0].toLowerCase() !== owner || !segments.every(isSafeStoragePathSegment)) return null;
  return segments.join('/');
}

export function buildOwnedStoragePath(ownerId, parentPath, childName) {
  if (!isSafeStoragePathSegment(childName)) return null;
  const parent = normalizeOwnedStoragePath(ownerId, parentPath);
  if (!parent && String(parentPath || '').toLowerCase() !== String(ownerId || '').toLowerCase()) return null;
  const candidate = `${parent || String(ownerId).toLowerCase()}/${childName}`;
  return normalizeOwnedStoragePath(ownerId, candidate);
}

/**
 * Create a read-only classification. When source scanning is incomplete,
 * every unreferenced object is deliberately downgraded to "unknown".
 */
export function summarizeCloudMediaInventory({ objects = [], referenceCounts = new Map(), scanComplete = true } = {}) {
  if (!Array.isArray(objects)) throw new Error('云端媒体对象列表格式无效。');
  if (!(referenceCounts instanceof Map)) throw new Error('云端媒体引用计数格式无效。');

  const seen = new Set();
  const entries = objects.map((object) => {
    const path = normalizeOwnedStoragePath(object?.ownerId, object?.path);
    if (!path || seen.has(path)) throw new Error('Storage 返回了越权路径、非法路径或重复对象，已停止盘点。');
    seen.add(path);
    const size = Number(object?.size);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('Storage 返回了无效的附件大小，已停止盘点。');
    const referenceCount = Math.max(0, Number(referenceCounts.get(path)) || 0);
    return {
      path,
      name: String(object?.name || path.split('/').pop() || '未命名附件'),
      size,
      contentType: String(object?.contentType || 'application/octet-stream'),
      createdAt: String(object?.createdAt || ''),
      updatedAt: String(object?.updatedAt || ''),
      referenceCount,
      referenced: referenceCount > 0,
      reviewAsUnused: Boolean(scanComplete && referenceCount === 0),
    };
  });

  const referencedEntries = entries.filter((entry) => entry.referenced);
  const reviewEntries = entries.filter((entry) => entry.reviewAsUnused);
  return {
    entries,
    totalObjects: entries.length,
    totalBytes: entries.reduce((total, entry) => total + entry.size, 0),
    referencedObjects: referencedEntries.length,
    referencedBytes: referencedEntries.reduce((total, entry) => total + entry.size, 0),
    reviewAsUnusedObjects: reviewEntries.length,
    reviewAsUnusedBytes: reviewEntries.reduce((total, entry) => total + entry.size, 0),
  };
}


export const CLOUD_MEDIA_CLEANUP_GRACE_MS = 24 * 60 * 60 * 1000;
export const MAX_CLOUD_MEDIA_CLEANUP_BATCH_SIZE = 100;

/**
 * A file is only eligible for manual orphan cleanup when every safety signal
 * is affirmative and both Storage timestamps prove it has been stable for the
 * full grace period. Missing or malformed timestamps always fail closed.
 */
export function isEligibleCloudMediaCleanupCandidate(
  entry,
  now = Date.now(),
  graceMs = CLOUD_MEDIA_CLEANUP_GRACE_MS,
) {
  if (!entry || typeof entry !== 'object') return false;
  if (entry.reviewAsUnused !== true || entry.referenced !== false || Number(entry.referenceCount) !== 0) return false;
  if (entry.pendingCleanup !== false || entry.pendingReconciliation !== false) return false;
  if (!Number.isSafeInteger(Number(entry.size)) || Number(entry.size) < 0) return false;

  const createdAt = Date.parse(String(entry.createdAt || ''));
  const updatedAt = Date.parse(String(entry.updatedAt || ''));
  const currentTime = Number(now);
  const grace = Number(graceMs);
  if (!Number.isFinite(createdAt) || !Number.isFinite(updatedAt)
    || !Number.isFinite(currentTime) || !Number.isFinite(grace) || grace < 0) {
    return false;
  }

  const lastChangedAt = Math.max(createdAt, updatedAt);
  return lastChangedAt <= currentTime - grace;
}

/** Returns no more than one explicitly confirmed deletion batch. */
export function selectCloudMediaCleanupBatch(entries, now = Date.now()) {
  if (!Array.isArray(entries)) return [];
  return entries
    .filter((entry) => isEligibleCloudMediaCleanupCandidate(entry, now))
    .slice(0, MAX_CLOUD_MEDIA_CLEANUP_BATCH_SIZE)
    .map((entry) => ({
      path: entry.path,
      size: entry.size,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    }));
}

/** Storage identity must remain unchanged between the first and second scan. */
export function isSameCloudMediaCleanupCandidate(left, right) {
  return Boolean(left && right
    && left.path === right.path
    && Number(left.size) === Number(right.size)
    && left.createdAt === right.createdAt
    && left.updatedAt === right.updatedAt);
}
