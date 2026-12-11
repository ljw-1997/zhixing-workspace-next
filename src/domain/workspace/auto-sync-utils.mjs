export const WORKSPACE_AUTO_PUSH_DEBOUNCE_MS = 850;
export const WORKSPACE_AUTO_PUSH_FOLLOWUP_MS = 150;
export const WORKSPACE_AUTO_PUSH_RETRY_BASE_MS = 4_000;
export const WORKSPACE_AUTO_PUSH_RETRY_MAX_MS = 5 * 60 * 1000;

/**
 * Automatic sync is allowed only after the current account has an established
 * remote baseline. First upload (revision 0), conflicts, external changes,
 * open drafts and recovery mode always require explicit user action.
 */
export function canAutomaticallyPushWorkspace(input) {
  if (!input || typeof input !== 'object') return false;
  return input.autoSyncEnabled === true
    && input.connection === 'connected'
    && typeof input.userId === 'string'
    && input.userId.length > 0
    && Number.isSafeInteger(input.remoteRevision)
    && input.remoteRevision > 0
    && input.localDirty === true
    && input.remoteChanged !== true
    && input.externalChange !== true
    && input.passwordRecovery !== true
    && input.hasActiveDraft !== true
    && input.legacyUpdateAvailable !== true
    && input.recoveryRequired !== true
    && input.autoPushInFlight !== true;
}
