interface LegacyWorkspaceSchema {
  validate(candidate: unknown): string[];
  unwrapBackup(parsed: unknown): Record<string, unknown>;
  isPlainObject(value: unknown): boolean;
}

interface LegacyMediaStore {
  isReference(value: string): boolean;
  getBlob(reference: string): Promise<Blob>;
  list(): Promise<Array<{ reference: string; name: string; type: string; size: number }>>;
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
