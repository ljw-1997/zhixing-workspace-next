/**
 * Pure helpers for a read-only local media inventory.
 * No candidate is considered safe to review as unused when reference scanning
 * was incomplete (for example, storage access was blocked or an undo queue was
 * malformed).
 */
export function summarizeMediaInventory({ records = [], localReferences = [], cloudReferences = [], scanComplete = true } = {}) {
  if (!Array.isArray(records) || !Array.isArray(localReferences) || !Array.isArray(cloudReferences)) {
    throw new Error('媒体盘点参数格式无效。');
  }
  const referenceCounts = new Map();
  for (const reference of localReferences) {
    if (typeof reference !== 'string' || !reference.startsWith('indexeddb-media://')) continue;
    referenceCounts.set(reference, (referenceCounts.get(reference) || 0) + 1);
  }

  const seen = new Set();
  const entries = records.map((record) => {
    const reference = String(record?.reference || '');
    if (!reference || seen.has(reference)) throw new Error('媒体存储返回了空引用或重复引用，已停止盘点。');
    seen.add(reference);
    const referenceCount = referenceCounts.get(reference) || 0;
    return {
      reference,
      name: String(record?.name || '未命名附件'),
      type: String(record?.type || 'application/octet-stream'),
      size: Math.max(0, Number(record?.size) || 0),
      createdAt: Math.max(0, Number(record?.createdAt) || 0),
      lastReferencedAt: Math.max(0, Number(record?.lastReferencedAt) || 0),
      referenceCount,
      referenced: referenceCount > 0,
      reviewAsUnused: scanComplete && referenceCount === 0,
    };
  });

  const missingLocalReferences = [...referenceCounts.keys()].filter((reference) => !seen.has(reference));
  const referencedItems = entries.filter((entry) => entry.referenced).length;
  const unreferencedItems = scanComplete ? entries.filter((entry) => entry.reviewAsUnused).length : 0;
  return {
    scanComplete: Boolean(scanComplete),
    totalItems: entries.length,
    totalBytes: entries.reduce((total, entry) => total + entry.size, 0),
    referencedItems,
    unreferencedItems,
    cloudReferenceCount: new Set(cloudReferences.filter((reference) => typeof reference === 'string' && reference.startsWith('supabase-storage://'))).size,
    missingLocalReferences,
    entries,
  };
}
