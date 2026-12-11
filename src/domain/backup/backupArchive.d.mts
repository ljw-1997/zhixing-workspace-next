export interface BackupArchiveFile {
  name: string;
  data: Blob | string | ArrayBuffer | Uint8Array;
}

export interface BackupArchiveApi {
  readonly MAX_ARCHIVE_BYTES: number;
  createZip(files: BackupArchiveFile[]): Promise<Blob>;
  readZip(input: Blob | ArrayBuffer | Uint8Array): Promise<Map<string, Blob>>;
  crc32(bytes: Uint8Array): number;
  safePath(path: string): string;
}

export declare const backupArchive: BackupArchiveApi;
export default backupArchive;
