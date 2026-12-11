import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

const [workspaceSql, mediaSql, verificationSql] = await Promise.all([
  read('../supabase/migrations/20261210011211_zhixing_workspace_schema_v1.sql'),
  read('../supabase/migrations/20261210011213_zhixing_private_knowledge_media_v1.sql'),
  read('../supabase/verification/phase10_7_rls-readonly.sql'),
]);

test('workspace RLS only grants authenticated users owner-scoped SELECT and INSERT', () => {
  assert.match(workspaceSql, /alter table public\.embedded_learning_workspaces enable row level security/i);
  assert.match(workspaceSql, /create policy "workspace_select_own"[\s\S]*?for select[\s\S]*?to authenticated[\s\S]*?using\s*\(\s*\(\s*select auth\.uid\(\)\s*\)\s*=\s*user_id\s*\)/i);
  assert.match(workspaceSql, /create policy "workspace_insert_own"[\s\S]*?for insert[\s\S]*?to authenticated[\s\S]*?with check\s*\(\s*\(\s*select auth\.uid\(\)\s*\)\s*=\s*user_id\s*\)/i);
  assert.doesNotMatch(workspaceSql, /create policy[^;]+for\s+delete/i);
});

test('workspace UPDATE policy constrains both the source and resulting owner', () => {
  const updatePolicy = workspaceSql.match(/create policy "workspace_update_own"[\s\S]*?;/i)?.[0] || '';
  assert.match(updatePolicy, /for update\s+to authenticated/i);
  assert.match(updatePolicy, /using\s*\(\s*\(\s*select auth\.uid\(\)\s*\)\s*=\s*user_id\s*\)/i);
  assert.match(updatePolicy, /with check\s*\(\s*\(\s*select auth\.uid\(\)\s*\)\s*=\s*user_id\s*\)/i);
  assert.match(workspaceSql, /revoke all on table public\.embedded_learning_workspaces from public, anon, authenticated, service_role/i);
  assert.match(workspaceSql, /grant select, insert, update on table public\.embedded_learning_workspaces to authenticated/i);
});

test('private media bucket and all four object policies stay owner-folder scoped', () => {
  assert.match(mediaSql, /'knowledge-media'\s*,\s*'knowledge-media'\s*,\s*false\s*,\s*52428800/i);
  const policyNames = [
    'knowledge_media_read_own',
    'knowledge_media_upload_own',
    'knowledge_media_update_own',
    'knowledge_media_delete_own',
  ];
  for (const name of policyNames) {
    const policy = mediaSql.match(new RegExp('create policy "' + name + '"[\\\\s\\\\S]*?;', 'i'))?.[0] || '';
    assert.ok(policy, 'missing policy: ' + name);
    assert.match(policy, /on storage\.objects[\s\S]*?to authenticated/i);
    assert.match(policy, /bucket_id\s*=\s*'knowledge-media'/i);
    assert.match(policy, /storage\.foldername\(name\)\)\[1\]\s*=\s*\(select auth\.uid\(\)\)::text/i);
    assert.doesNotMatch(policy, /\busing\s*\(\s*true\s*\)|\bwith check\s*\(\s*true\s*\)/i);
  }
});

test('manual RLS verification is transaction-scoped, read-only, and uses authenticated role', () => {
  assert.match(verificationSql, /^\s*begin\s*;/i);
  assert.match(verificationSql, /set local role authenticated/i);
  assert.match(verificationSql, /request\.jwt\.claim\.sub/i);
  assert.match(verificationSql, /request\.jwt\.claims/i);
  assert.match(verificationSql, /public\.embedded_learning_workspaces/i);
  assert.match(verificationSql, /storage\.objects/i);
  assert.match(verificationSql, /\brollback\s*;\s*$/i);
  assert.doesNotMatch(verificationSql, /\b(insert\s+into|update\s+[\w.]+\s+set|delete\s+from|truncate)\b/i);
  assert.doesNotMatch(verificationSql, /service_role|sb_secret_/i);
});
