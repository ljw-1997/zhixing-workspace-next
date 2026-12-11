/**
 * Stable TypeScript boundary for the shared local media repository.
 *
 * The implementation is now a first-party ESM module. It intentionally keeps
 * the V21.2.10 IndexedDB database name, version and object-store schema so
 * existing local attachment references and blobs remain readable.
 */
import mediaStore from './mediaStore.mjs';

export interface LocalMediaRecord {
  reference: string;
  name: string;
  type: string;
  size: number;
  createdAt?: number;
  lastReferencedAt?: number;
  contentHash?: string;
}

export interface LocalMediaUploadItem {
  blob: Blob;
  name?: string;
  mime?: string;
  type?: string;
}

export interface LocalMediaDeduplicatedResult {
  references: string[];
  createdReferences: string[];
  reusedCount: number;
}

export interface LocalMediaStoreApi {
  isReference(value: string): boolean;
  put(blob: Blob, metadata?: { name?: string; mime?: string; type?: string }): Promise<string>;
  putMany(items: LocalMediaUploadItem[]): Promise<string[]>;
  putManyDeduplicated(items: LocalMediaUploadItem[]): Promise<LocalMediaDeduplicatedResult>;
  get(reference: string): Promise<unknown>;
  getBlob(reference: string): Promise<Blob>;
  getObjectUrl(reference: string): Promise<string>;
  deleteMany(references: string[]): Promise<number>;
  deleteManyIf(references: string[], shouldDelete: (reference: string, record: { lastReferencedAt?: number }) => boolean): Promise<number>;
  list(): Promise<LocalMediaRecord[]>;
  getMany(references: string[]): Promise<Array<{ reference: string; blob: Blob; name: string; type: string; size: number }>>;
  estimate(): Promise<StorageEstimate | null>;
  requestPersistence(): Promise<boolean>;
}

export function isLocalMediaStoreAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

export function getLocalMediaStore(): LocalMediaStoreApi {
  if (!isLocalMediaStoreAvailable()) {
    throw new Error('当前浏览器不支持 IndexedDB，无法读取离线附件。请更新浏览器或使用云端附件存储。');
  }
  return mediaStore;
}
