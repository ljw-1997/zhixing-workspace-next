export function collectRichMediaReferenceCandidates(content: unknown): string[];
export const CLOUD_MEDIA_PAGE_SIZE: 100;
export const MAX_CLOUD_MEDIA_SCAN_OBJECTS: 200000;
export const MAX_CLOUD_MEDIA_SCAN_ENTRIES: 250000;
export const MAX_CLOUD_MEDIA_FOLDER_DEPTH: 8;

export function isSafeStoragePathSegment(value: unknown): value is string;
export function normalizeOwnedStoragePath(ownerId: string, path: unknown): string | null;
export function buildOwnedStoragePath(ownerId: string, parentPath: string, childName: unknown): string | null;

export interface CloudMediaInventoryObject {
  ownerId: string;
  path: string;
  name?: string;
  size: number;
  contentType?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface CloudMediaInventoryEntry {
  path: string;
  name: string;
  size: number;
  contentType: string;
  createdAt: string;
  updatedAt: string;
  referenceCount: number;
  referenced: boolean;
  reviewAsUnused: boolean;
  pendingCleanup?: boolean;
  pendingReconciliation?: boolean;
  unreferencedSince?: string | null;
}

export function summarizeCloudMediaInventory(input: {
  objects?: CloudMediaInventoryObject[];
  referenceCounts?: Map<string, number>;
  scanComplete?: boolean;
}): {
  entries: CloudMediaInventoryEntry[];
  totalObjects: number;
  totalBytes: number;
  referencedObjects: number;
  referencedBytes: number;
  reviewAsUnusedObjects: number;
  reviewAsUnusedBytes: number;
};

export const CLOUD_MEDIA_CLEANUP_GRACE_MS: 86400000;
export const MAX_CLOUD_MEDIA_CLEANUP_BATCH_SIZE: 100;

export function isEligibleCloudMediaCleanupCandidate(
  entry: Partial<CloudMediaInventoryEntry> | null | undefined,
  now?: number,
  graceMs?: number,
): boolean;

export function selectCloudMediaCleanupBatch(
  entries: CloudMediaInventoryEntry[],
  now?: number,
): Array<Pick<CloudMediaInventoryEntry, 'path' | 'size' | 'createdAt' | 'updatedAt'> & { unreferencedSince: string }>; 

export function isSameCloudMediaCleanupCandidate(
  left: Partial<CloudMediaInventoryEntry> | null | undefined,
  right: Partial<CloudMediaInventoryEntry> | null | undefined,
): boolean;

export const LEGACY_PENDING_STORAGE_GC_PREFIX: 'embedded-learning-pending-storage-gc-v1:';

export function removeVerifiedLegacyCleanupQueuePaths(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  ownerId: string,
  verifiedAbsentPaths: string[],
): { removed: number; remaining: number };

export const MAX_CLOUD_MEDIA_CLEANUP_GRACE_LEDGER_ENTRIES: 10000;

export interface CloudMediaObservedInventoryEntry extends Omit<
  CloudMediaInventoryEntry,
  'pendingCleanup' | 'pendingReconciliation' | 'unreferencedSince'
> {
  pendingCleanup: boolean;
  pendingReconciliation: boolean;
  unreferencedSince: string | null;
}

export function reconcileCloudMediaCleanupGraceLedger(
  entries: CloudMediaInventoryEntry[],
  previousLedger: string | null,
  context: {
    ownerId: string;
    remoteRevision: number;
    localFingerprint: string;
    remoteFingerprint: string;
  },
  now?: number,
): {
  entries: CloudMediaObservedInventoryEntry[];
  ledger: string;
  changed: boolean;
};
