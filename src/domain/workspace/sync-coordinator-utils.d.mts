export const SYNC_RETRY_BASE_MS: 1000;
export const SYNC_RETRY_MAX_MS: 300000;
export function getSyncRetryDelay(attempt: number, randomValue?: number, baseMs?: number, maxMs?: number): number;
export function isRetryableSyncError(error: unknown): boolean;
export function retryWithBackoff<T>(
  task: (attempt: number) => Promise<T>,
  options?: {
    maxAttempts?: number;
    shouldRetry?: (error: unknown) => boolean;
    sleep?: (milliseconds: number) => Promise<void>;
    random?: () => number;
    baseMs?: number;
    maxMs?: number;
    onRetry?: (info: { attempt: number; delay: number; error: unknown }) => void;
  },
): Promise<T>;
export function isNewerRemoteRevision(candidate: unknown, current: unknown): boolean;
