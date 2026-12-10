import Dexie, { type Table } from 'dexie';
import type { WorkspaceV5 } from '../../domain/workspace/types';

export interface WorkspaceRow {
  id: 'active';
  schemaVersion: 5;
  state: WorkspaceV5;
  source: 'legacy-localStorage' | 'json-import' | 'fresh' | 'remote-pull';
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
