import { database, type RecoveryRow, type WorkspaceRow } from './database';
import type { WorkspaceV5 } from '../../domain/workspace/types';
import { workspaceFingerprint } from '../../domain/workspace/workspace-normalizer.mjs';

export async function getWorkspaceRow(): Promise<WorkspaceRow | undefined> {
  return database.workspaces.get('active');
}

export async function saveWorkspace(
  state: WorkspaceV5,
  source: WorkspaceRow['source'],
  options: { overwrite?: boolean; recoveryReason?: string } = {},
): Promise<WorkspaceRow> {
  const now = new Date().toISOString();
  const next: WorkspaceRow = {
    id: 'active',
    schemaVersion: 5,
    state,
    source,
    fingerprint: workspaceFingerprint(state),
    updatedAt: now,
  };

  return database.transaction('rw', database.workspaces, database.recovery, async () => {
    const current = await database.workspaces.get('active');
    if (current && !options.overwrite) {
      throw new Error('本地已存在新工作区数据；为防止覆盖，请先明确确认替换操作。');
    }
    if (current) {
      const backup: RecoveryRow = {
        id: `snapshot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        reason: options.recoveryReason || '工作区替换前自动快照',
        source: current.source,
        raw: JSON.stringify(current.state),
        createdAt: now,
      };
      await database.recovery.add(backup);
    }
    await database.workspaces.put(next);
    return next;
  });
}

export async function saveRecoverySnapshot(raw: string, source: string, reason: string): Promise<void> {
  const row: RecoveryRow = {
    id: `recovery-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    source,
    reason,
    raw,
    createdAt: new Date().toISOString(),
  };
  await database.recovery.add(row);
}

export async function listRecoverySnapshots(): Promise<RecoveryRow[]> {
  return database.recovery.orderBy('createdAt').reverse().toArray();
}
