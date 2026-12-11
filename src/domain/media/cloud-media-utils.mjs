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


export const MAX_CLOUD_MEDIA_CLEANUP_BATCH_SIZE = 100;

/**
 * An object is eligible for immediate manual review only after a complete
 * inventory confirms it is unreferenced and its queue state is known.
 * No object-age or observation-duration requirement is applied. Exact
 * Storage metadata is still captured and compared across the pre-delete scans.
 */
export function isEligibleCloudMediaCleanupCandidate(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (entry.reviewAsUnused !== true || entry.referenced !== false || Number(entry.referenceCount) !== 0) return false;
  if (typeof entry.pendingCleanup !== 'boolean' || entry.pendingReconciliation !== false) return false;
  if (!Number.isSafeInteger(Number(entry.size)) || Number(entry.size) < 0) return false;
  // Timestamps remain mandatory metadata for exact cross-scan identity checks;
  // their age is deliberately not used as an eligibility condition.
  if (!Number.isFinite(Date.parse(String(entry.createdAt || '')))
    || !Number.isFinite(Date.parse(String(entry.updatedAt || '')))) return false;
  return true;
}

/** Returns no more than one explicitly confirmed deletion batch. */
export function selectCloudMediaCleanupBatch(entries) {
  if (!Array.isArray(entries)) return [];
  return entries
    .filter((entry) => isEligibleCloudMediaCleanupCandidate(entry))
    .slice(0, MAX_CLOUD_MEDIA_CLEANUP_BATCH_SIZE)
    .map((entry) => ({
      path: entry.path,
      size: entry.size,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    }));
}

/** Storage identity must remain unchanged between the review and delete scans. */
export function isSameCloudMediaCleanupCandidate(left, right) {
  return Boolean(left && right
    && left.path === right.path
    && Number(left.size) === Number(right.size)
    && left.createdAt === right.createdAt
    && left.updatedAt === right.updatedAt);
}

export const LEGACY_PENDING_STORAGE_GC_PREFIX = 'embedded-learning-pending-storage-gc-v1:';

/**
 * Persist cloud Storage cleanup intent in the V21.2.10-compatible owner queue.
 *
 * This queue is only an intent ledger. Vue never executes it automatically:
 * actual deletion remains behind the complete inventory, explicit confirmation,
 * double-scan and post-delete verification pipeline.
 */
export function enqueueLegacyCleanupQueueReferences(storage, references) {
  if (!storage || typeof storage.getItem !== 'function'
    || typeof storage.setItem !== 'function' || typeof storage.removeItem !== 'function') {
    throw new Error('Cloud cleanup queue storage is unavailable.');
  }
  if (!Array.isArray(references)) throw new Error('Cloud cleanup references must be an array.');

  const grouped = new Map();
  for (const reference of references) {
    if (typeof reference !== 'string' || !/^supabase-storage:\/\/knowledge-media\//i.test(reference)) continue;
    const match = reference.match(/^supabase-storage:\/\/knowledge-media\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/(.+)$/i);
    if (!match) throw new Error('Cloud cleanup reference is malformed; no queue entries were changed.');
    const ownerId = match[1].toLowerCase();
    const path = normalizeOwnedStoragePath(ownerId, ownerId + '/' + match[2]);
    if (!path || path !== ownerId + '/' + match[2]) {
      throw new Error('Cloud cleanup reference contains an unsafe Storage path; no queue entries were changed.');
    }
    if (!grouped.has(ownerId)) grouped.set(ownerId, new Set());
    grouped.get(ownerId).add(path);
  }

  const pendingWrites = [];
  let added = 0;
  for (const [ownerId, nextPaths] of grouped) {
    const key = LEGACY_PENDING_STORAGE_GC_PREFIX + ownerId;
    const raw = storage.getItem(key);
    let existing = [];
    if (raw !== null) {
      try { existing = JSON.parse(raw); }
      catch { throw new Error('Cloud cleanup queue is not valid JSON; it was left unchanged.'); }
      if (!Array.isArray(existing)) throw new Error('Cloud cleanup queue must be an array; it was left unchanged.');
    }
    const merged = new Set();
    for (const item of existing) {
      const value = typeof item === 'string'
        ? item
        : item && typeof item === 'object' && !Array.isArray(item) ? item.path : null;
      const normalized = normalizeOwnedStoragePath(ownerId, value);
      if (!normalized || normalized !== value) {
        throw new Error('Cloud cleanup queue contains an invalid or foreign path; it was left unchanged.');
      }
      merged.add(normalized);
    }
    const before = merged.size;
    nextPaths.forEach((path) => merged.add(path));
    if (merged.size > 20_000) throw new Error('Cloud cleanup queue exceeds the 20,000-path safety limit.');
    added += merged.size - before;
    pendingWrites.push({ key, paths: [...merged] });
  }

  pendingWrites.forEach(({ key, paths }) => {
    if (paths.length) storage.setItem(key, JSON.stringify(paths));
    else storage.removeItem(key);
  });
  return { added, owners: pendingWrites.length };
}



/**
 * Remove only legacy GC intent paths whose objects were proven absent by a
 * complete post-delete Storage scan. The old queue is owner-scoped localStorage;
 * malformed data is left untouched and reported to the caller.
 */
export function removeVerifiedLegacyCleanupQueuePaths(storage, ownerId, verifiedAbsentPaths) {
  const owner = String(ownerId || '').toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(owner)) {
    throw new Error('Legacy cleanup queue owner UUID is invalid.');
  }
  if (!storage || typeof storage.getItem !== 'function'
    || typeof storage.setItem !== 'function' || typeof storage.removeItem !== 'function') {
    throw new Error('Legacy cleanup queue storage is unavailable.');
  }
  if (!Array.isArray(verifiedAbsentPaths)) {
    throw new Error('Verified absent Storage paths must be an array.');
  }

  const resolved = new Set();
  for (const path of verifiedAbsentPaths) {
    const normalized = normalizeOwnedStoragePath(owner, path);
    if (!normalized || normalized !== path) {
      throw new Error('A verified cleanup path is outside the current owner folder.');
    }
    resolved.add(normalized);
  }
  if (!resolved.size) return { removed: 0, remaining: 0 };

  const key = LEGACY_PENDING_STORAGE_GC_PREFIX + owner;
  const raw = storage.getItem(key);
  if (raw === null) return { removed: 0, remaining: 0 };

  let entries;
  try {
    entries = JSON.parse(raw);
  } catch {
    throw new Error('Legacy cleanup queue is not valid JSON; it was left unchanged.');
  }
  if (!Array.isArray(entries)) {
    throw new Error('Legacy cleanup queue must be an array; it was left unchanged.');
  }

  let removed = 0;
  const remaining = entries.filter((entry) => {
    // V21.2.10 stores strings. Accept the earlier object form, but never
    // discard an entry that cannot be normalized to this exact owner folder.
    const path = typeof entry === 'string'
      ? entry
      : entry && typeof entry === 'object' && !Array.isArray(entry)
        ? entry.path
        : null;
    const normalized = normalizeOwnedStoragePath(owner, path);
    if (!normalized) throw new Error('Legacy cleanup queue contains an invalid or foreign path; it was left unchanged.');
    if (!resolved.has(normalized)) return true;
    removed += 1;
    return false;
  });

  if (removed > 0) {
    if (remaining.length) storage.setItem(key, JSON.stringify(remaining));
    else storage.removeItem(key);
  }
  return { removed, remaining: remaining.length };
}

