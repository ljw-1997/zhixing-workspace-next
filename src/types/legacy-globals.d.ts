interface LegacyWorkspaceSchema {
  validate(candidate: unknown): string[];
  unwrapBackup(parsed: unknown): Record<string, unknown>;
  isPlainObject(value: unknown): boolean;
}

interface LegacyMediaStore {
  isReference(value: string): boolean;
  put(blob: Blob, metadata?: { name?: string; mime?: string; type?: string }): Promise<string>;
  putManyDeduplicated(items: Array<{ blob: Blob; name?: string; mime?: string; type?: string }>): Promise<{ references: string[]; createdReferences: string[]; reusedCount: number }>;
  getBlob(reference: string): Promise<Blob>;
  getObjectUrl(reference: string): Promise<string>;
  deleteMany(references: string[]): Promise<number>;
  deleteManyIf?(references: string[], shouldDelete: (reference: string, record: { lastReferencedAt?: number }) => boolean): Promise<number>;
  list(): Promise<Array<{ reference: string; name: string; type: string; size: number; createdAt?: number; lastReferencedAt?: number }>>;
  estimate(): Promise<StorageEstimate | null>;
}

declare global {
  var EmbeddedWorkspaceSchema: LegacyWorkspaceSchema | undefined;
  var EmbeddedMediaStore: LegacyMediaStore | undefined;

  interface Window {
    EmbeddedWorkspaceSchema?: LegacyWorkspaceSchema;
    EmbeddedMediaStore?: LegacyMediaStore;
  }
}

export {};
