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
 * is affirmative, it has been continuously observed as unreferenced for the
 * full grace period under one workspace baseline, and both Storage timestamps
 * prove it has been stable for the same period. Missing timestamps always fail closed.
 */
export function isEligibleCloudMediaCleanupCandidate(
  entry,
  now = Date.now(),
  graceMs = CLOUD_MEDIA_CLEANUP_GRACE_MS,
) {
  if (!entry || typeof entry !== 'object') return false;
  if (entry.reviewAsUnused !== true || entry.referenced !== false || Number(entry.referenceCount) !== 0) return false;
  // A legacy pending-GC path is an old deletion intent, not a live media
  // reference. It may enter this manual pipeline only after the same full scan,
  // 24-hour Storage metadata grace and double-confirmation checks. New media
  // reconciliation entries still block cleanup until their upload outcome is
  // resolved explicitly.
  if (typeof entry.pendingCleanup !== 'boolean' || entry.pendingReconciliation !== false) return false;
  if (!Number.isSafeInteger(Number(entry.size)) || Number(entry.size) < 0) return false;

  const unreferencedSince = Date.parse(String(entry.unreferencedSince || ''));
  const currentTime = Number(now);
  const grace = Number(graceMs);
  if (!Number.isFinite(unreferencedSince) || unreferencedSince > currentTime
    || !Number.isFinite(currentTime) || !Number.isFinite(grace) || grace < 0
    || unreferencedSince > currentTime - grace) {
    return false;
  }

  const createdAt = Date.parse(String(entry.createdAt || ''));
  const updatedAt = Date.parse(String(entry.updatedAt || ''));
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
      unreferencedSince: entry.unreferencedSince,
    }));
}

/** Storage identity must remain unchanged between the first and second scan. */
export function isSameCloudMediaCleanupCandidate(left, right) {
  return Boolean(left && right
    && left.path === right.path
    && Number(left.size) === Number(right.size)
    && left.createdAt === right.createdAt
    && left.updatedAt === right.updatedAt
    && left.unreferencedSince === right.unreferencedSince);
}


export const LEGACY_PENDING_STORAGE_GC_PREFIX = 'embedded-learning-pending-storage-gc-v1:';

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

export const MAX_CLOUD_MEDIA_CLEANUP_GRACE_LEDGER_ENTRIES = 10000;

/**
 * Maintain a conservative local record of when an object was first observed as
 * unreferenced under one exact, synchronized workspace baseline. Storage
 * created_at/updated_at alone cannot prove how long an object has been orphaned.
 *
 * Any workspace revision/fingerprint change, reference, pending reconciliation,
 * or Storage metadata change restarts or removes the grace entry. This also
 * ensures legacy queue strings (which have no enqueue timestamp) start a new
 * 24-hour observation window the first time Vue sees them.
 */
export function reconcileCloudMediaCleanupGraceLedger(
  entries,
  previousLedger,
  context,
  now = Date.now(),
) {
  if (!Array.isArray(entries)) throw new Error('Cloud media grace ledger entries must be an array.');
  const ownerId = String(context?.ownerId || '').toLowerCase();
  const remoteRevision = Number(context?.remoteRevision);
  const localFingerprint = String(context?.localFingerprint || '');
  const remoteFingerprint = String(context?.remoteFingerprint || '');
  const currentTime = Number(now);
  if (!UUID_PATTERN.test(ownerId) || !Number.isSafeInteger(remoteRevision) || remoteRevision < 1
    || !localFingerprint || localFingerprint !== remoteFingerprint || !Number.isFinite(currentTime)) {
    throw new Error('Cloud media cleanup grace requires a matching, confirmed remote workspace baseline.');
  }

  let parsed = null;
  if (previousLedger !== null && previousLedger !== undefined && previousLedger !== '') {
    try {
      parsed = typeof previousLedger === 'string' ? JSON.parse(previousLedger) : previousLedger;
    } catch {
      throw new Error('Cloud media cleanup grace ledger is invalid JSON; no cleanup candidates were created.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
      || parsed.version !== 1 || !parsed.context
      || !parsed.entries || typeof parsed.entries !== 'object' || Array.isArray(parsed.entries)) {
      throw new Error('Cloud media cleanup grace ledger has an unsupported shape; no cleanup candidates were created.');
    }
  }

  const contextValue = { ownerId, remoteRevision, localFingerprint, remoteFingerprint };
  const previousContext = parsed?.context;
  const sameBaseline = Boolean(previousContext
    && String(previousContext.ownerId || '').toLowerCase() === ownerId
    && Number(previousContext.remoteRevision) === remoteRevision
    && previousContext.localFingerprint === localFingerprint
    && previousContext.remoteFingerprint === remoteFingerprint);
  const previousEntries = sameBaseline ? parsed.entries : {};
  const nextEntries = {};
  const resultEntries = [];

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error('Cloud media inventory contains a malformed cleanup entry.');
    }
    const path = normalizeOwnedStoragePath(ownerId, entry.path);
    if (!path || path !== entry.path) throw new Error('Cloud media cleanup entry has an invalid owner-scoped path.');

    const unreferenced = entry.reviewAsUnused === true
      && entry.referenced === false
      && Number(entry.referenceCount) === 0
      && entry.pendingReconciliation === false;
    if (!unreferenced) {
      resultEntries.push({ ...entry, unreferencedSince: null });
      continue;
    }
    if (typeof entry.pendingCleanup !== 'boolean') {
      throw new Error('Cloud media cleanup queue state is unknown; no cleanup candidates were created.');
    }

    const size = Number(entry.size);
    const createdAt = String(entry.createdAt || '');
    const updatedAt = String(entry.updatedAt || '');
    if (!Number.isSafeInteger(size) || size < 0
      || !Number.isFinite(Date.parse(createdAt)) || !Number.isFinite(Date.parse(updatedAt))) {
      resultEntries.push({ ...entry, unreferencedSince: null });
      continue;
    }

    const prior = previousEntries[path];
    const priorFirstSeenAt = Number(prior?.firstSeenAt);
    const signatureMatches = Boolean(prior
      && Number(prior.size) === size
      && prior.createdAt === createdAt
      && prior.updatedAt === updatedAt
      && prior.pendingCleanup === entry.pendingCleanup
      && Number.isSafeInteger(priorFirstSeenAt)
      && priorFirstSeenAt >= Math.max(Date.parse(createdAt), Date.parse(updatedAt))
      && priorFirstSeenAt <= currentTime);
    const firstSeenAt = signatureMatches ? priorFirstSeenAt : Math.floor(currentTime);
    nextEntries[path] = {
      size,
      createdAt,
      updatedAt,
      pendingCleanup: entry.pendingCleanup,
      firstSeenAt,
    };
    resultEntries.push({
      ...entry,
      unreferencedSince: new Date(firstSeenAt).toISOString(),
    });
    if (Object.keys(nextEntries).length > MAX_CLOUD_MEDIA_CLEANUP_GRACE_LEDGER_ENTRIES) {
      throw new Error('Cloud media cleanup grace ledger exceeds its bounded entry limit; cleanup has been disabled.');
    }
  }

  const ledger = JSON.stringify({ version: 1, context: contextValue, entries: nextEntries });
  return { entries: resultEntries, ledger, changed: ledger !== (typeof previousLedger === 'string' ? previousLedger : '') };
}
