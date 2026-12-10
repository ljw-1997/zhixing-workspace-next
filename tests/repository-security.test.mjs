import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('Supabase public config rejects privileged secret keys', async () => {
  const source = await read('../src/infrastructure/supabase/config.ts');
  assert.match(source, /service_role\|sb_secret_/i);
  assert.match(source, /只能填写 sb_publishable_/);
  assert.match(source, /embedded-learning-hub-supabase-config-v1/);
  assert.match(source, /localStorage\.setItem\(LEGACY_CONFIG_KEY/);
});

test('cloud writes use revision compare-and-swap and never blind overwrite', async () => {
  const source = await read('../src/services/supabaseWorkspaceService.ts');
  assert.match(source, /\.eq\('revision', expectedRevision\)/);
  assert.match(source, /status: 'conflict'/);
  assert.match(source, /expectedRevision === 0/);
  assert.match(source, /unresolvedMedia/);
  assert.match(source, /data:\|blob:/);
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
