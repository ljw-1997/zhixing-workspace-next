export const MAX_WORKSPACE_MEDIA_CONCURRENCY: 2;
export function normalizeLegacyWorkspaceMediaMime(value: unknown): string;
export function getWorkspaceMediaDataMime(reference: string): string;
export function parseWorkspaceMediaDataUrl(
  reference: string,
  maxBytes?: number,
): { blob: Blob; mime: string };
export function runBoundedConcurrent<T, R>(
  items: T[],
  worker: (item: T, index: number) => Promise<R>,
  concurrency?: number,
): Promise<R[]>;
