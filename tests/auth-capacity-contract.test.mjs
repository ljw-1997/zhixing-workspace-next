import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('password reset uses Supabase recovery session and an app-base redirect', async () => {
  const [service, coordinator, app, settings, client] = await Promise.all([
    read('../src/services/supabaseWorkspaceService.ts'),
    read('../src/services/workspaceSyncCoordinator.ts'),
    read('../src/App.vue'),
    read('../src/views/SettingsView.vue'),
    read('../src/infrastructure/supabase/client.ts'),
  ]);
  assert.match(service, /resetPasswordForEmail\(normalizedEmail, \{ redirectTo \}\)/);
  assert.match(service, /new URL\(import\.meta\.env\.BASE_URL/);
  assert.match(service, /searchParams\.set\('zhixing_auth', 'recovery'\)/);
  assert.match(client, /flowType: 'pkce'/);
  assert.match(app, /markPasswordRecoveryStarted/);
  assert.match(service, /auth\.updateUser\(\{ password: value \}\)/);
  assert.match(service, /auth\.getUser\(\)/);
  assert.match(coordinator, /event === 'PASSWORD_RECOVERY'/);
  assert.match(coordinator, /passwordRecovery: boolean/);
  assert.match(app, /syncState\.value\.passwordRecovery/);
  assert.match(settings, /sendPasswordRecoveryEmail/);
  assert.match(settings, /saveRecoveredPassword/);
  assert.match(settings, /passwordRecovery/);
});

test('recovery and login UI avoids revealing whether an email address exists', async () => {
  const [service, settings] = await Promise.all([
    read('../src/services/supabaseWorkspaceService.ts'),
    read('../src/views/SettingsView.vue'),
  ]);
  assert.match(service, /preventing account enumeration/);
  assert.match(settings, /不会透露邮箱是否已注册/);
  assert.match(settings, /两次输入的新密码不一致/);
});

test('project usage is fetched through an authenticated Edge Function, never with a browser secret', async () => {
  const [service, edge, setup, settings, sql, config] = await Promise.all([
    read('../src/services/supabaseWorkspaceService.ts'),
    read('../supabase/functions/usage-monitor/index.ts'),
    read('../supabase/USAGE-MONITOR-SETUP.md'),
    read('../src/views/SettingsView.vue'),
    read('../supabase/sql/usage-monitor.sql'),
    read('../supabase/config.toml'),
  ]);
  assert.match(service, /client\.functions\.invoke\('usage-monitor'/);
  assert.match(edge, /withSupabase\([\s\S]*auth: \"user\"/);
  assert.match(edge, /USAGE_MONITOR_ALLOWED_USER_IDS/);
  assert.match(edge, /ctx\.supabaseAdmin\.rpc\(\"get_project_usage\"\)/);
  assert.match(setup, /USAGE_MONITOR_ALLOWED_USER_IDS/);
  assert.match(settings, /capacityUsage\.database_bytes/);
  assert.doesNotMatch(service, /service_role|sb_secret_/);
  assert.match(sql, /SECURITY INVOKER/);
  assert.match(sql, /SET search_path = ''/);
  assert.match(sql, /pg_database_size\(pg_catalog\.current_database\(\)\)/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.get_project_usage\(\) FROM PUBLIC/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.get_project_usage\(\) FROM anon, authenticated/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.get_project_usage\(\) TO service_role/);
  assert.match(config, /\[functions\.usage-monitor\]\s*verify_jwt = true/);
});
