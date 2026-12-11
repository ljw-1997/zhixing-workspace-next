export interface WorkspaceResetPolicyInput {
  busy?: boolean;
  legacyUpdateAvailable?: boolean;
  recoveryRequired?: boolean;
  remoteChanged?: boolean;
  externalChange?: boolean;
  autoPushInFlight?: boolean;
  hasActiveDraft?: boolean;
  autoSyncEnabled?: boolean;
  remoteRevision?: number | null;
}

export interface WorkspaceResetPolicy {
  canReset: boolean;
  blockedReason: string;
  willSyncToCloud: boolean;
  requiresManualRemoteReview: boolean;
}

export function getWorkspaceResetPolicy(input?: WorkspaceResetPolicyInput): WorkspaceResetPolicy;
