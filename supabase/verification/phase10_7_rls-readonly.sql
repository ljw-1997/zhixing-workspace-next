-- Phase 10.7: read-only PostgreSQL RLS verification.
-- Run in Supabase SQL Editor as a database owner, only against a test project
-- or a project where you are authorized to inspect the selected test identities.
--
-- Replace both UUID placeholders before running:
--   TEST_USER_A_UUID: user A, who owns a seeded workspace and optional media.
--   TEST_USER_B_UUID: a different Auth user B.
--
-- This script does NOT create users, insert/update/delete rows, or touch Storage
-- file bytes. It runs SELECT statements as the authenticated database role and
-- rolls back the transaction at the end. It tests database RLS with simulated
-- JWT claims, not the Auth HTTP API or Storage signed-request path.

begin;

set local role authenticated;

select set_config('request.jwt.claim.sub', 'TEST_USER_A_UUID', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"TEST_USER_A_UUID","role":"authenticated"}',
  true
);

select
  'user_a_owner_context' as context,
  auth.uid()::text as simulated_auth_uid,
  (select count(*) from public.embedded_learning_workspaces) as visible_workspace_rows,
  (select count(*) from storage.objects where bucket_id = 'knowledge-media') as visible_knowledge_media_rows;

select set_config('request.jwt.claim.sub', 'TEST_USER_B_UUID', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"TEST_USER_B_UUID","role":"authenticated"}',
  true
);

select
  'user_b_non_owner_context' as context,
  auth.uid()::text as simulated_auth_uid,
  (select count(*) from public.embedded_learning_workspaces) as visible_workspace_rows,
  (select count(*) from storage.objects where bucket_id = 'knowledge-media') as visible_knowledge_media_rows;

rollback;
