import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { isPublicSupabaseKey } from '../src/infrastructure/supabase/public-key.mjs';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

function makeJwt(payload) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.test-signature`;
}

test('Supabase public config accepts publishable and anon keys but rejects privileged JWTs', async () => {
  const source = await read('../src/infrastructure/supabase/config.ts');
  assert.match(source, /isPublicSupabaseKey/);
  assert.match(source, /embedded-learning-hub-supabase-config-v1/);
  assert.match(source, /localStorage\.setItem\(LEGACY_CONFIG_KEY/);

  assert.equal(isPublicSupabaseKey('sb_publishable_example-key'), true);
  assert.equal(isPublicSupabaseKey(makeJwt({ role: 'anon' })), true);
  assert.equal(isPublicSupabaseKey(makeJwt({ role: 'service_role' })), false);
  assert.equal(isPublicSupabaseKey(makeJwt({ role: 'authenticated' })), false);
  assert.equal(isPublicSupabaseKey(makeJwt({ sub: 'no-role-claim' })), false);
  assert.equal(isPublicSupabaseKey('sb_secret_do-not-accept'), false);
  assert.equal(isPublicSupabaseKey('eyJ.invalid.signature'), false);
  assert.equal(isPublicSupabaseKey(''), false);
});



test('legacy compatibility app rejects privileged keys in both saved and submitted config', async () => {
  const helper = await read('../public/legacy/public-key.js');
  const syncClient = await read('../public/legacy/sync-client.js');
  const html = await read('../public/legacy/index.html');
  const sandbox = { window: { atob }, TextDecoder };
  vm.runInNewContext(helper, sandbox);

  const isPublic = sandbox.window.ZhixingPublicKey.isPublicSupabaseKey;
  assert.equal(isPublic('sb_publishable_example-key'), true);
  assert.equal(isPublic(makeJwt({ role: 'anon' })), true);
  assert.equal(isPublic(makeJwt({ role: 'service_role' })), false);
  assert.equal(isPublic(makeJwt({ role: 'authenticated' })), false);
  assert.equal(isPublic(makeJwt({ sub: 'no-role-claim' })), false);
  assert.equal(isPublic('sb_secret_do-not-accept'), false);
  assert.equal(isPublic('eyJ.invalid.signature'), false);

  assert.match(syncClient, /candidateKey/);
  assert.match(syncClient, /isPublicSupabaseKey\(candidateKey\)/);
  assert.match(syncClient, /if \(!isPublicSupabaseKey\(publishableKey\)\)/);
  assert.ok(
    html.indexOf('./public-key.js') < html.indexOf('./sync-client.js'),
    'legacy key validator must load before the sync client',
  );
});

test('cloud writes use revision compare-and-swap and never blind overwrite', async () => {
  const source = await read('../src/services/supabaseWorkspaceService.ts');
  assert.match(source, /\.eq\('revision', expectedRevision\)/);
  assert.match(source, /status: 'conflict'/);
  assert.match(source, /expectedRevision === 0/);
  assert.match(source, /unresolvedMedia/);
  assert.match(source, /data:|blob:/);
  assert.match(source, /不会上传媒体二进制/);
});

test('Supabase schema keeps per-user ownership and RLS policies', async () => {
  const source = await read('../supabase/sql/workspace-schema.sql');
  assert.match(source, /enable row level security/i);
  assert.match(source, /auth\.uid\(\)\)\s*=\s*user_id/i);
  assert.match(source, /with check/i);
});

test('media bucket is private and object paths are user scoped', async () => {
  const source = await read('../supabase/sql/storage-media.sql');
  assert.match(source, /knowledge-media/i);
  assert.match(source, /public\s*=\s*false/i);
  assert.match(source, /storage\.foldername\(name\)/i);
});

test('workspace mutations reject stale IndexedDB snapshots and changed legacy mirrors', async () => {
  const repository = await read('../src/infrastructure/db/workspaceRepository.ts');
  const store = await read('../src/stores/workspace.ts');
  assert.match(repository, /current\.fingerprint !== expectedFingerprint/);
  assert.match(store, /workspaceFingerprint\(workspace\.value\)/);
  assert.match(store, /assertLegacyMirrorMatches\(expectedFingerprint\)/);
  assert.match(store, /legacyUpdateAvailable\.value = true/);
  assert.match(store, /本次保存已停止/);
});

test('daily record edits retain optimistic snapshot protection and delete undo state', async () => {
  const store = await read('../src/stores/workspace.ts');
  assert.match(store, /JSON\.stringify\(current\) !== JSON\.stringify\(expectedRecord\)/);
  assert.match(store, /RECORD_UNDO_WINDOW_MS = 10_000/);
  assert.match(store, /sessionStorage\.setItem\(RECORD_UNDO_KEY/);
  assert.match(store, /undoDeleteRecord/);
});


test('dashboard keeps weekly work-life summaries and domain-specific record shortcuts', async () => {
  const dashboard = await read('../src/views/DashboardView.vue');
  const records = await read('../src/views/RecordsView.vue');
  assert.match(dashboard, /本周记录/);
  assert.match(dashboard, /本周投入/);
  assert.match(dashboard, /query: \{ create: domain\.name \}/);
  assert.match(records, /route\.query\.create/);
  assert.match(records, /form\.value\.domain = requestedDomain/);
});
