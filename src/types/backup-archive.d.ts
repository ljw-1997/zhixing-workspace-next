declare global {
  interface LegacyBackupArchiveFile {
    name: string;
    data: Blob | string | ArrayBuffer | Uint8Array;
  }

  interface LegacyBackupArchiveApi {
    MAX_ARCHIVE_BYTES: number;
    createZip(files: LegacyBackupArchiveFile[]): Promise<Blob>;
    readZip(input: Blob | ArrayBuffer | Uint8Array): Promise<Map<string, Blob>>;
    safePath(path: string): string;
  }

  var EmbeddedBackupArchive: LegacyBackupArchiveApi | undefined;

  interface Window {
    EmbeddedBackupArchive?: LegacyBackupArchiveApi;
  }
}

export {};
