/**
 * Typed boundary for the V21.2.10 IndexedDB media store.
 *
 * The implementation intentionally reuses the existing database (name and
 * schema version) so the old workbench and the Vue app never open competing
 * IndexedDB schemas or copy attachment blobs into a second database.
 */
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

export interface LegacyMediaStoreApi {
  isReference(value: string): boolean;
  put(blob: Blob, metadata?: { name?: string; mime?: string; type?: string }): Promise<string>;
  putManyDeduplicated?(items: LocalMediaUploadItem[]): Promise<LocalMediaDeduplicatedResult>;
  getBlob(reference: string): Promise<Blob>;
  getObjectUrl(reference: string): Promise<string>;
  deleteMany(references: string[]): Promise<number>;
  deleteManyIf?(references: string[], shouldDelete: (reference: string, record: { lastReferencedAt?: number }) => boolean): Promise<number>;
  list(): Promise<LocalMediaRecord[]>;
  estimate(): Promise<StorageEstimate | null>;
  requestPersistence?(): Promise<boolean>;
}

export function isLocalMediaStoreAvailable(): boolean {
  return typeof window !== 'undefined'
    && Boolean(window.EmbeddedMediaStore)
    && typeof window.EmbeddedMediaStore?.list === 'function';
}

export function getLocalMediaStore(): LegacyMediaStoreApi {
  if (!isLocalMediaStoreAvailable()) {
    throw new Error('本地附件存储尚未加载。请刷新页面后重试，或检查旧版媒体存储脚本是否正常加载。');
  }
  return window.EmbeddedMediaStore as LegacyMediaStoreApi;
}
