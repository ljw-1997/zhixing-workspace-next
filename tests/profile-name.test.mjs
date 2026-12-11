import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { MAX_PROFILE_NAME_CHARS, normalizeProfileName } from '../src/domain/profile/profile-utils.mjs';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('profile names are trimmed, bounded, and default to the legacy greeting', () => {
  assert.equal(normalizeProfileName('  知行用户  '), '知行用户');
  assert.equal(normalizeProfileName(''), '朋友');
  assert.equal(normalizeProfileName('   '), '朋友');
  assert.equal(normalizeProfileName(null), '朋友');
  assert.equal(normalizeProfileName('名'.repeat(80)).length, MAX_PROFILE_NAME_CHARS);
  assert.equal(MAX_PROFILE_NAME_CHARS, 30);
});

test('profile preference is saved in the existing workspace transaction and shown in the Vue app', async () => {
  const [store, settings, app, dashboard, router] = await Promise.all([
    read('../src/stores/workspace.ts'),
    read('../src/views/SettingsView.vue'),
    read('../src/App.vue'),
    read('../src/views/DashboardView.vue'),
    read('../src/app/router.ts'),
  ]);
  assert.match(store, /async function updateProfileName\([\s\S]*?commitMutation\(/);
  assert.match(store, /draft\.profileName = profileName/);
  assert.match(settings, /v-model="profileNameDraft"/);
  assert.match(settings, /store\.updateProfileName\(clean\)/);
  assert.match(app, /profileInitial/);
  assert.match(dashboard, /displayName/);
  assert.match(router, /name: 'search'.*component: SearchView/);
});

test('the global search route opens real record, resource, and note detail views', async () => {
  const [app, records, resources, knowledge, searchView] = await Promise.all([
    read('../src/App.vue'),
    read('../src/views/RecordsView.vue'),
    read('../src/views/ResourcesView.vue'),
    read('../src/views/KnowledgeView.vue'),
    read('../src/views/SearchView.vue'),
  ]);
  assert.match(app, /class="app-global-search"/);
  assert.match(searchView, /searchWorkspace\(store\.workspace, query\.value\)/);
  assert.match(records, /route\.query\.recordId/);
  assert.match(resources, /route\.query\.resourceId/);
  assert.match(knowledge, /route\.query\.noteId/);
});
