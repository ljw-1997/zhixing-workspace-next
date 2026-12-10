import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { WorkspaceV5 } from '../domain/workspace/types';
import { defaultWorkspace } from '../domain/workspace/workspace-normalizer.mjs';
import { applyRemoteSnapshot, bootstrapWorkspace, importJsonBackup, importLatestLegacySnapshot } from '../services/workspaceMigration';
import { getWorkspaceRow } from '../infrastructure/db/workspaceRepository';

export const useWorkspaceStore = defineStore('workspace', () => {
  const workspace = ref<WorkspaceV5>(defaultWorkspace());
  const initialized = ref(false);
  const loading = ref(false);
  const error = ref('');
  const recoveryRequired = ref(false);
  const legacyUpdateAvailable = ref(false);
  const source = ref('fresh');
  const lastUpdatedAt = ref('');

  const counts = computed(() => ({
    records: workspace.value.records.length,
    resources: workspace.value.resources.length,
    notes: workspace.value.notes.length,
    transactions: workspace.value.ledgerTransactions.length,
  }));

  async function loadSavedRow() {
    const row = await getWorkspaceRow();
    if (row) {
      workspace.value = row.state;
      source.value = row.source;
      lastUpdatedAt.value = row.updatedAt;
    }
  }

  async function init() {
    if (initialized.value || loading.value) return;
    loading.value = true;
    error.value = '';
    try {
      const result = await bootstrapWorkspace();
      if (result.state) workspace.value = result.state;
      source.value = 'source' in result ? result.source : source.value;
      legacyUpdateAvailable.value = result.status === 'legacy-update-available';
      recoveryRequired.value = result.status === 'recovery-required';
      if (result.status === 'recovery-required') error.value = result.reason;
      await loadSavedRow();
      initialized.value = true;
    } catch (cause) {
      error.value = (cause as Error).message || '工作区初始化失败。';
    } finally {
      loading.value = false;
    }
  }

  async function refreshFromLegacy() {
    loading.value = true;
    error.value = '';
    try {
      workspace.value = await importLatestLegacySnapshot();
      source.value = 'legacy-localStorage';
      legacyUpdateAvailable.value = false;
      recoveryRequired.value = false;
      await loadSavedRow();
    } catch (cause) {
      error.value = (cause as Error).message;
      throw cause;
    } finally { loading.value = false; }
  }

  async function importJson(text: string) {
    loading.value = true;
    error.value = '';
    try {
      workspace.value = await importJsonBackup(text);
      source.value = 'json-import';
      legacyUpdateAvailable.value = false;
      recoveryRequired.value = false;
      await loadSavedRow();
    } catch (cause) {
      error.value = (cause as Error).message;
      throw cause;
    } finally { loading.value = false; }
  }

  async function applyRemote(state: unknown) {
    loading.value = true;
    error.value = '';
    try {
      workspace.value = await applyRemoteSnapshot(state);
      source.value = 'remote-pull';
      legacyUpdateAvailable.value = false;
      recoveryRequired.value = false;
      await loadSavedRow();
    } catch (cause) {
      error.value = (cause as Error).message;
      throw cause;
    } finally { loading.value = false; }
  }

  return {
    workspace, initialized, loading, error, recoveryRequired, legacyUpdateAvailable,
    source, lastUpdatedAt, counts, init, refreshFromLegacy, importJson, applyRemote,
  };
});
