export const MAX_MEDIA_RECONCILIATION_QUEUE_ITEMS: number;
export interface MediaReconciliationQueueEntry {
  reference: string;
  enqueuedAt: number;
}
export interface MediaReconciliationStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export function readMediaReconciliationQueue(
  storage: MediaReconciliationStorage,
  ownerId: string,
): MediaReconciliationQueueEntry[];
export function enqueueMediaReconciliationReferences(
  storage: MediaReconciliationStorage,
  ownerId: string,
  references: string[],
  now?: number,
): number;
export function removeMediaReconciliationReferences(
  storage: MediaReconciliationStorage,
  ownerId: string,
  references: string[],
): number;
