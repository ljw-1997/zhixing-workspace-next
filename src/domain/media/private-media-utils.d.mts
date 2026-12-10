export const PRIVATE_MEDIA_BUCKET: 'knowledge-media';
export const MAX_PRIVATE_MEDIA_BYTES: number;

export interface ParsedPrivateMediaReference {
  ownerId: string;
  objectName: string;
  path: string;
  reference: string;
}

export function isMediaUuid(value: unknown): value is string;
export function getStableLocalMediaId(reference: unknown): string | null;
export function parsePrivateMediaReference(reference: unknown): ParsedPrivateMediaReference | null;
export function normalizePrivateMediaMime(value: unknown, fallback?: string): string;
export function isSupportedPrivateMediaMime(value: unknown): boolean;
export function getPrivateMediaExtension(mime: unknown, fileName?: string): string;
export function buildPrivateMediaObjectPath(ownerId: string, objectId: string, mime: string, fileName?: string): string;
export function createPrivateMediaReference(ownerId: string, objectName: string): string;
export function assertPrivateMediaBlob<T extends Blob>(blob: T, maxBytes?: number): T;
export function areMediaBlobsEqual(left: Blob, right: Blob, chunkBytes?: number): Promise<boolean>;
