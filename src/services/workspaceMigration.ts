import {
  LEGACY_STORAGE_KEY,
  defaultWorkspace,
  normalizeWorkspace,
  parseWorkspaceBackup,
  workspaceFingerprint,
} from '../domain/workspace/workspace-normalizer.mjs';
import type { WorkspaceV5 } from '../domain/workspace/types';
import {
  getWorkspaceRow,
  saveRecoverySnapshot,
  saveWorkspace,
} from '../infrastructure/db/workspaceRepository';

export type BootstrapResult =
  | { status: 'loaded'; state: WorkspaceV5; source: string; legacyChanged: false }
  | { status: 'migrated'; state: WorkspaceV5; source: 'legacy-localStorage'; legacyChanged: false }
  | { status: 'legacy-update-available'; state: WorkspaceV5; source: string; legacyChanged: true }
  | { status: 'recovery-required'; state: WorkspaceV5 | null; reason: string };

function readLegacyRaw(): string | null {
  try { return window.localStorage.getItem(LEGACY_STORAGE_KEY); }
  catch (error) { throw new Error(`无法读取旧版本地数据：${String((error as Error)?.message || error)}`); }
}

function parseLegacyRaw(raw: string): WorkspaceV5 {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); }
  catch { throw new Error('旧版本地工作区不是有效 JSON；原文已进入恢复保护，未执行覆盖。'); }
  return normalizeWorkspace(parsed, { strict: true }) as WorkspaceV5;
}

export async function bootstrapWorkspace(): Promise<BootstrapResult> {
  const current = await getWorkspaceRow();
  let raw: string | null;
  try { raw = readLegacyRaw(); }
  catch (error) {
    return { status: 'recovery-required', state: current?.state || null, reason: (error as Error).message };
  }

  if (raw === null) {
    if (current) return { status: 'loaded', state: current.state, source: current.source, legacyChanged: false };
    const fresh = defaultWorkspace() as WorkspaceV5;
    const row = await saveWorkspace(fresh, 'fresh');
    return { status: 'loaded', state: row.state, source: row.source, legacyChanged: false };
  }

  let legacyState: WorkspaceV5;
  try { legacyState = parseLegacyRaw(raw); }
  catch (error) {
    await saveRecoverySnapshot(raw, 'legacy-localStorage', (error as Error).message);
    return { status: 'recovery-required', state: current?.state || null, reason: (error as Error).message };
  }

  const legacyFingerprint = workspaceFingerprint(legacyState);
  if (!current) {
    const row = await saveWorkspace(legacyState, 'legacy-localStorage');
    return { status: 'migrated', state: row.state, source: 'legacy-localStorage', legacyChanged: false };
  }

  if (legacyFingerprint !== current.fingerprint) {
    return { status: 'legacy-update-available', state: current.state, source: current.source, legacyChanged: true };
  }
  return { status: 'loaded', state: current.state, source: current.source, legacyChanged: false };
}

export async function importLatestLegacySnapshot(): Promise<WorkspaceV5> {
  const raw = readLegacyRaw();
  if (raw === null) throw new Error('没有找到旧版本地工作区。请先在旧版完整工作台中确认数据已加载。');
  const state = parseLegacyRaw(raw);
  await saveWorkspace(state, 'legacy-localStorage', {
    overwrite: true,
    recoveryReason: '重新导入旧版 V21.2.10 工作区之前的自动快照',
  });
  return state;
}

export async function importJsonBackup(text: string): Promise<WorkspaceV5> {
  const state = parseWorkspaceBackup(text) as WorkspaceV5;
  await saveWorkspace(state, 'json-import', {
    overwrite: true,
    recoveryReason: '导入 JSON 备份之前的自动快照',
  });
  return state;
}

export async function applyRemoteSnapshot(candidate: unknown): Promise<WorkspaceV5> {
  const state = normalizeWorkspace(candidate, { strict: true }) as WorkspaceV5;
  await saveWorkspace(state, 'remote-pull', {
    overwrite: true,
    recoveryReason: '应用云端工作区之前的自动快照',
  });
  return state;
}

export async function exportJsonBackup(state: WorkspaceV5): Promise<Blob> {
  const payload = {
    app: 'zhixing-workspace',
    version: 5,
    exportedAt: new Date().toISOString(),
    state,
  };
  return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
}
