export interface MediaStoreRecord {
  id: string;
  blob: Blob;
  name: string;
  type: string;
  size: number;
  createdAt: number;
  lastReferencedAt?: number;
  contentHash?: string;
  dedupeKey?: string;
  fingerprintKey?: string;
  fingerprintPending?: string;
}

export interface MediaStoreItem {
  blob: Blob;
  name?: string;
  mime?: string;
  type?: string;
}

export interface MediaStoreDeduplicatedResult {
  references: string[];
  createdReferences: string[];
  reusedCount: number;
}

export interface MediaStoreApi {
  readonly DB_NAME: string;
  readonly MAX_FILE_BYTES: number;
  readonly REF_PREFIX: string;
  isReference(value: string): boolean;
  parseReference(reference: string): string | null;
  put(blob: Blob, metadata?: { name?: string; mime?: string; type?: string }): Promise<string>;
  putMany(items: MediaStoreItem[]): Promise<string[]>;
  putManyDeduplicated(items: MediaStoreItem[]): Promise<MediaStoreDeduplicatedResult>;
  get(reference: string): Promise<MediaStoreRecord | undefined>;
  getBlob(reference: string): Promise<Blob>;
  getObjectUrl(reference: string): Promise<string>;
  deleteMany(references: string[]): Promise<number>;
  deleteManyIf(references: string[], shouldDelete?: (reference: string, record: MediaStoreRecord) => boolean): Promise<number>;
  list(): Promise<Array<{ reference: string; name: string; type: string; size: number; createdAt: number; lastReferencedAt: number; contentHash: string }>>;
  getMany(references: string[]): Promise<Array<{ reference: string; blob: Blob; name: string; type: string; size: number }>>;
  estimate(): Promise<StorageEstimate | null>;
  requestPersistence(): Promise<boolean>;
}

export declare const mediaStore: MediaStoreApi;
export default mediaStore;
