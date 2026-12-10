import Dexie, { type Table } from 'dexie';
import type { WorkspaceV5 } from '../../domain/workspace/types';
import { normalizeWorkspace, workspaceFingerprint } from '../../domain/workspace/workspace-normalizer.mjs';

export interface WorkspaceRow {
  id: 'active';
  schemaVersion: 5;
  state: WorkspaceV5;
  source: 'legacy-localStorage' | 'json-import' | 'zip-import' | 'fresh' | 'remote-pull';
  fingerprint: string;
  updatedAt: string;
}

export interface RecoveryRow {
  id: string;
  reason: string;
  source: string;
  raw: string;
  createdAt: string;
}

export interface MetadataRow { key: string; value: string; updatedAt: string }

class ZhixingDatabase extends Dexie {
  workspaces!: Table<WorkspaceRow, string>;
  recovery!: Table<RecoveryRow, string>;
  metadata!: Table<MetadataRow, string>;

  constructor() {
    super('zhixing-workspace-next');
    this.version(1).stores({
      workspaces: '&id, schemaVersion, updatedAt',
      recovery: '&id, createdAt, source',
      metadata: '&key, updatedAt',
    });
  }
}

export const database = new ZhixingDatabase();

export async function getWorkspaceRow(): Promise<WorkspaceRow | undefined> {
  return database.workspaces.get('active');
}

/**
 * Atomically reads, clones, validates, fingerprints and writes the current workspace.
 * IndexedDB serializes concurrent read/write transactions, avoiding lost updates from
 * two Vue components or tabs that save at nearly the same time.
 */
export async function mutateWorkspace<T>(
  mutator: (draft: WorkspaceV5) => T,
  expectedFingerprint: string,
): Promise<{ row: WorkspaceRow; result: T }> {
  return database.transaction('rw', database.workspaces, async () => {
    const current = await database.workspaces.get('active');
    if (!current) throw new Error('本地工作区尚未初始化，请刷新页面后重试。');
    if (current.fingerprint !== expectedFingerprint) {
      throw new Error('工作区已在另一个浏览器标签页中更新。为避免覆盖，请刷新页面后重新检查最新数据。');
    }

    const draft = structuredClone(current.state) as WorkspaceV5;
    const result = mutator(draft);
    const validated = normalizeWorkspace(draft, { strict: true });
    const row: WorkspaceRow = {
      ...current,
      id: 'active',
      schemaVersion: 5,
      state: validated,
      fingerprint: workspaceFingerprint(validated),
      updatedAt: new Date().toISOString(),
    };
    await database.workspaces.put(row);
    return { row, result };
  });
}

/**
 * Replace the whole workspace only when the exact snapshot reviewed by the user
 * is still current. The recovery snapshot and replacement are committed atomically.
 * beforeCommit is synchronous so callers can check the legacy localStorage mirror
 * while the IndexedDB read/write transaction is still active.
 */
export async function replaceWorkspaceIfFingerprint(
  state: WorkspaceV5,
  source: WorkspaceRow['source'],
  expectedFingerprint: string | null,
  recoveryReason: string,
  beforeCommit?: () => void,
): Promise<WorkspaceRow> {
  const validated = normalizeWorkspace(state, { strict: true });
  const now = new Date().toISOString();
  const next: WorkspaceRow = {
    id: 'active',
    schemaVersion: 5,
    state: validated,
    source,
    fingerprint: workspaceFingerprint(validated),
    updatedAt: now,
  };

  return database.transaction('rw', database.workspaces, database.recovery, async () => {
    const current = await database.workspaces.get('active');
    const matchesBaseline = expectedFingerprint === null ? !current : Boolean(current && current.fingerprint === expectedFingerprint);
    if (!matchesBaseline) {
      throw new Error('准备恢复期间本地工作区已被其他标签页或设备修改。为避免覆盖新数据，恢复已取消；请重新读取工作区后再次选择备份。');
    }
    beforeCommit?.();
    if (current) {
      await database.recovery.add({
        id: `snapshot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        reason: recoveryReason,
        source: current.source,
        raw: JSON.stringify(current.state),
        createdAt: now,
      });
    }
    await database.workspaces.put(next);
    return next;
  });
}

export async function saveWorkspace(
  state: WorkspaceV5,
  source: WorkspaceRow['source'],
  options: { overwrite?: boolean; recoveryReason?: string } = {},
): Promise<WorkspaceRow> {
  const validated = normalizeWorkspace(state, { strict: true });
  const now = new Date().toISOString();
  const next: WorkspaceRow = {
    id: 'active',
    schemaVersion: 5,
    state: validated,
    source,
    fingerprint: workspaceFingerprint(validated),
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
