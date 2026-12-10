import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const adapter = fs.readFileSync(new URL('../src/infrastructure/media/legacyMediaStore.ts', import.meta.url), 'utf8');
const knowledgeRepository = fs.readFileSync(new URL('../src/services/knowledgeMediaRepository.ts', import.meta.url), 'utf8');
const mediaRepository = fs.readFileSync(new URL('../src/services/mediaRepository.ts', import.meta.url), 'utf8');
const legacyStore = fs.readFileSync(new URL('../public/legacy/media-store.js', import.meta.url), 'utf8');
const settingsView = fs.readFileSync(new URL('../src/views/SettingsView.vue', import.meta.url), 'utf8');

test('Vue uses one typed adapter for the shared legacy media database', () => {
  assert.match(adapter, /export function getLocalMediaStore/);
  assert.match(adapter, /window\.EmbeddedMediaStore/);
  assert.match(adapter, /putManyDeduplicated\?/);
  assert.match(adapter, /deleteManyIf\?/);
  assert.doesNotMatch(knowledgeRepository, /window\.EmbeddedMediaStore/);
  assert.match(knowledgeRepository, /getLocalMediaStore\(\)/);
});

test('the adapter reuses the existing versioned IndexedDB media store', () => {
  assert.match(legacyStore, /const DB_NAME = 'zhixing-workspace-media'/);
  assert.match(legacyStore, /const DB_VERSION = 5/);
  assert.match(adapter, /schema version\)/);
  assert.doesNotMatch(adapter, /indexedDB\.open\(/);
});

test('media inventory covers both workspaces, undo queues, and cross-tab leases', () => {
  assert.match(mediaRepository, /getWorkspaceRow/);
  assert.match(mediaRepository, /LEGACY_STORAGE_KEY/);
  assert.match(mediaRepository, /knowledge-delete-undo/);
  assert.match(mediaRepository, /embedded-lab-delete-undo-v2/);
  assert.match(mediaRepository, /embedded-lab-delete-undo-v1/);
  assert.match(mediaRepository, /LOCAL_LEASE_PREFIX/);
});

test('media settings are read-only and do not expose destructive cleanup actions', () => {
  assert.match(settingsView, /inspectMediaRepository/);
  assert.match(settingsView, /只读/);
  assert.doesNotMatch(settingsView, /deleteMany\(|storage\.from\([^)]*\)\.remove\(|清理未引用附件/);
});
