export const WORKSPACE_AUTO_PUSH_DEBOUNCE_MS: 850;
export const WORKSPACE_AUTO_PUSH_FOLLOWUP_MS: 150;
export const WORKSPACE_AUTO_PUSH_RETRY_BASE_MS: 4000;
export const WORKSPACE_AUTO_PUSH_RETRY_MAX_MS: 300000;

export interface AutomaticWorkspacePushState {
  autoSyncEnabled: boolean;
  connection: string;
  userId: string;
  remoteRevision: number | null;
  localDirty: boolean;
  remoteChanged?: boolean;
  externalChange?: boolean;
  passwordRecovery?: boolean;
  hasActiveDraft?: boolean;
  legacyUpdateAvailable?: boolean;
  recoveryRequired?: boolean;
  autoPushInFlight?: boolean;
}

export function canAutomaticallyPushWorkspace(
  input: AutomaticWorkspacePushState | null | undefined,
): boolean;
