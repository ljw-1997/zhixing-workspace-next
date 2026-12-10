import type { WorkspaceV5 } from './types';
export const LEGACY_STORAGE_KEY: 'embedded-lab-workspace-v1';
export const WORKSPACE_SCHEMA_VERSION: 5;
export function defaultWorkspace(): WorkspaceV5;
export function normalizeWorkspace(candidate: unknown, options?: { strict?: boolean }): WorkspaceV5;
export function unwrapBackup(parsed: unknown): Record<string, unknown>;
export function parseWorkspaceBackup(text: string): WorkspaceV5;
export function workspaceFingerprint(value: unknown): string;
export function collectWorkspaceMediaReferences(workspace: WorkspaceV5): string[];
