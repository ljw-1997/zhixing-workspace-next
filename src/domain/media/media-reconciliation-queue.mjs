import { isMediaUuid, parsePrivateMediaReference } from './private-media-utils.mjs';

const QUEUE_PREFIX = 'zhixing-workspace-next.private-media-reconcile.v1:';
export const MAX_MEDIA_RECONCILIATION_QUEUE_ITEMS = 20_000;

function ownerPrefix(ownerId) {
  if (!isMediaUuid(ownerId)) throw new Error('媒体核验队列的用户 ID 无效。');
  return QUEUE_PREFIX + ownerId.toLowerCase() + ':';
}

function keyForReference(ownerId, reference) {
  const parsed = parsePrivateMediaReference(reference);
  if (!parsed || parsed.ownerId !== ownerId.toLowerCase()) {
    throw new Error('媒体核验队列拒绝其他用户或格式无效的 Storage 引用。');
  }
  return ownerPrefix(ownerId) + parsed.objectName;
}

function readEntry(storage, key, ownerId) {
  const raw = storage.getItem(key);
  if (raw === null) throw new Error('媒体核验队列在读取期间发生变化，请重试。');
  let entry;
  try { entry = JSON.parse(raw); }
  catch { throw new Error('媒体核验队列记录不是有效 JSON；已停止覆盖队列。'); }
  const parsed = parsePrivateMediaReference(entry?.reference);
  const enqueuedAt = Number(entry?.enqueuedAt);
  if (!parsed || parsed.ownerId !== ownerId.toLowerCase()
    || !Number.isFinite(enqueuedAt) || enqueuedAt <= 0) {
    throw new Error('媒体核验队列记录格式异常；已停止覆盖队列。');
  }
  if (keyForReference(ownerId, parsed.reference) !== key) {
    throw new Error('媒体核验队列键与对象引用不一致；已停止覆盖队列。');
  }
  return { reference: parsed.reference, enqueuedAt };
}

/**
 * Use one key per object so independent tabs do not lose each other's queue
 * updates through a read/modify/write race on a shared JSON array.
 */
export function readMediaReconciliationQueue(storage, ownerId) {
  if (!storage || typeof storage.length !== 'number' || typeof storage.key !== 'function'
    || typeof storage.getItem !== 'function') {
    throw new Error('浏览器持久媒体核验队列不可用。');
  }
  const prefix = ownerPrefix(ownerId);
  const entries = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (!key || !key.startsWith(prefix)) continue;
    entries.push(readEntry(storage, key, ownerId));
    if (entries.length > MAX_MEDIA_RECONCILIATION_QUEUE_ITEMS) {
      throw new Error('媒体核验队列超过安全上限；已停止处理。');
    }
  }
  return entries.sort((left, right) => left.enqueuedAt - right.enqueuedAt);
}

export function enqueueMediaReconciliationReferences(storage, ownerId, references, now = Date.now()) {
  if (!storage || typeof storage.setItem !== 'function') {
    throw new Error('浏览器持久媒体核验队列不可用；未开始上传媒体。');
  }
  if (!Array.isArray(references)) throw new Error('媒体核验候选列表无效。');
  const unique = [...new Set(references)];
  const prefix = ownerPrefix(ownerId);
  // Read and validate existing rows first. A corrupt queue must never be silently
  // reset, because it may contain the only durable record of an uncertain upload.
  const existing = readMediaReconciliationQueue(storage, ownerId);
  const planned = unique.map((reference) => ({ reference, key: keyForReference(ownerId, reference) }));
  const additions = planned.filter(({ key }) => storage.getItem(key) === null).length;
  if (existing.length + additions > MAX_MEDIA_RECONCILIATION_QUEUE_ITEMS) {
    throw new Error('媒体核验队列已达到安全上限；已停止上传。');
  }
  let added = 0;
  for (const { reference, key } of planned) {
    const current = storage.getItem(key);
    if (current !== null) {
      readEntry(storage, key, ownerId);
      continue;
    }
    storage.setItem(key, JSON.stringify({
      reference: parsePrivateMediaReference(reference).reference,
      enqueuedAt: Math.max(1, Number(now) || Date.now()),
    }));
    added += 1;
  }
  return added;
}

export function removeMediaReconciliationReferences(storage, ownerId, references) {
  if (!storage || typeof storage.removeItem !== 'function') {
    throw new Error('浏览器持久媒体核验队列不可用。');
  }
  if (!Array.isArray(references)) throw new Error('媒体核验完成列表无效。');
  // Validate every candidate before removing any queue row.
  const keys = [...new Set(references)].map((reference) => keyForReference(ownerId, reference));
  keys.forEach((key) => {
    if (storage.getItem(key) !== null) readEntry(storage, key, ownerId);
  });
  keys.forEach((key) => storage.removeItem(key));
  return keys.length;
}
