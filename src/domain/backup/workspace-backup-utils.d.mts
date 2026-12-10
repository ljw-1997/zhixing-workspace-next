export const FULL_BACKUP_FORMAT: 'zhixing-workspace-full-backup';
export const FULL_BACKUP_FORMAT_VERSION: 1;
export const MAX_FULL_BACKUP_BYTES: number;
export const MAX_BACKUP_MEDIA_BYTES: number;
export const MAX_BACKUP_MEDIA_ITEMS: number;
export const MAX_BACKUP_MANIFEST_BYTES: number;

export interface FullBackupManifestEntry {
  reference: string;
  archivePath: string;
  name: string;
  type: string;
  size: number;
}

export interface ValidatedFullBackupEntry extends FullBackupManifestEntry {
  blob: Blob;
  restore: boolean;
}

export interface FullBackupValidationResult {
  entries: ValidatedFullBackupEntry[];
  totalBytes: number;
  restoreCount: number;
  skippedUnreferencedCount: number;
  strictMediaManifest: boolean;
}

export function collectWorkspaceBackupMediaReferences(workspace: unknown): string[];
export function validateFullBackupManifest(
  manifest: unknown,
  files: Map<string, Blob>,
  expectedReferences: string[],
): FullBackupValidationResult;
export function rewriteWorkspaceBackupMediaReferences<T extends { notes: Array<{ content: string }> }>(
  workspace: T,
  referenceMap: Map<string, string>,
): T;
export function safeBackupFileName(value: unknown, fallback?: string): string;
