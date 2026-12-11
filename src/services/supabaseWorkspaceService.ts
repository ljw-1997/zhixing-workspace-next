import type { User } from '@supabase/supabase-js';
import type { WorkspaceV5 } from '../domain/workspace/types';
import { getSupabaseClient } from '../infrastructure/supabase/client';
import { collectWorkspaceMediaReferences } from '../domain/workspace/workspace-normalizer.mjs';
import { normalizeProjectUsage, type ProjectUsageMetrics } from '../domain/supabase/project-usage.mjs';

const TABLE = 'embedded_learning_workspaces';

export interface RemoteWorkspace {
  user_id: string;
  state: WorkspaceV5;
  revision: number;
  updated_at: string | null;
}

export type PushResult =
  | { status: 'saved'; revision: number; updatedAt: string }
  | { status: 'conflict'; current: RemoteWorkspace | null };

export async function getSignedInUser(): Promise<User | null> {
  const client = await getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.auth.getUser();
  if (error) throw error;
  return data.user;
}

export async function signInWithPassword(email: string, password: string): Promise<User> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('尚未配置 Supabase。');
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  if (!data.user) throw new Error('登录成功但未返回用户信息。');
  return data.user;
}

export async function signUpWithPassword(email: string, password: string): Promise<{ user: User | null; needsEmailConfirmation: boolean }> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('尚未配置 Supabase。');
  const { data, error } = await client.auth.signUp({ email, password });
  if (error) throw error;
  return { user: data.user, needsEmailConfirmation: !data.session };
}

export async function signOut(): Promise<void> {
  const client = await getSupabaseClient();
  if (!client) return;
  const { error } = await client.auth.signOut();
  if (error) throw error;
}

export type ProjectUsage = ProjectUsageMetrics;

export async function requestPasswordReset(email: string): Promise<void> {
  const normalizedEmail = String(email || '').trim();
  if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error('请输入有效的邮箱地址。');
  }
  const client = await getSupabaseClient();
  if (!client) throw new Error('尚未配置 Supabase。');
  const redirect = new URL(import.meta.env.BASE_URL || '/', window.location.origin);
  redirect.searchParams.set('zhixing_auth', 'recovery');
  const redirectTo = redirect.toString();
  const { error } = await client.auth.resetPasswordForEmail(normalizedEmail, { redirectTo });
  if (error) throw error;
  // Supabase intentionally returns the same success shape whether or not the
  // email exists, preventing account enumeration.
}

export async function updateSignedInPassword(password: string): Promise<void> {
  const value = String(password || '');
  if (value.length < 8) throw new Error('新密码至少需要 8 个字符。');
  const client = await getSupabaseClient();
  if (!client) throw new Error('尚未配置 Supabase。');
  const { data: authData, error: authError } = await client.auth.getUser();
  if (authError) throw authError;
  if (!authData.user) throw new Error('密码恢复会话已失效，请重新打开邮件中的链接。');
  const { error } = await client.auth.updateUser({ password: value });
  if (error) throw error;
}

export async function fetchProjectUsage(): Promise<ProjectUsage> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('尚未配置 Supabase。');
  const user = await getSignedInUser();
  if (!user) throw new Error('请先登录 Supabase，再查看项目容量。');
  if (!client.functions || typeof client.functions.invoke !== 'function') {
    throw new Error('当前 Supabase SDK 不支持 Edge Functions 调用。');
  }
  const { data, error } = await client.functions.invoke('usage-monitor', { body: {} });
  if (error) {
    let message = error.message || '容量查询失败。';
    const response = (error as { context?: Response }).context;
    if (response && typeof response.json === 'function') {
      try {
        const detail = await response.clone().json() as { error?: unknown; message?: unknown };
        if (typeof detail?.error === 'string') message = detail.error;
        else if (typeof detail?.message === 'string') message = detail.message;
      } catch { /* Keep the SDK error when the Edge Function returned non-JSON. */ }
    }
    if (/not found|404/i.test(message)) {
      throw new Error('容量监控 Edge Function 尚未部署。请按 supabase/USAGE-MONITOR-SETUP.md 完成 SQL、函数和用户 UUID 白名单配置。');
    }
    throw new Error(message);
  }
  try { return normalizeProjectUsage(data); }
  catch (cause) {
    throw new Error((cause as Error).message + ' 请检查 usage-monitor Edge Function 与 SQL 统计函数版本。');
  }
}

export async function fetchRemoteWorkspace(): Promise<RemoteWorkspace | null> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('尚未配置 Supabase。');
  const user = await getSignedInUser();
  if (!user) throw new Error('请先登录 Supabase。');
  const { data, error } = await client
    .from(TABLE)
    .select('user_id,state,revision,updated_at')
    .eq('user_id', user.id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    user_id: data.user_id,
    state: data.state as WorkspaceV5,
    revision: Number(data.revision) || 1,
    updated_at: data.updated_at,
  };
}

/** Read only the remote revision metadata for the coordinator's polling fallback. */
export async function fetchRemoteWorkspaceRevision(): Promise<{ revision: number; updated_at: string | null } | null> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('尚未配置 Supabase。');
  const user = await getSignedInUser();
  if (!user) throw new Error('请先登录 Supabase。');
  const { data, error } = await client
    .from(TABLE)
    .select('revision,updated_at')
    .eq('user_id', user.id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const revision = Number(data.revision);
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('云端 revision 元数据无效。');
  return { revision, updated_at: data.updated_at || null };
}

/**
 * Revision compare-and-swap. This method never overwrites a remote version unless
 * the caller provides the exact revision it most recently reviewed.
 */
export async function pushWorkspaceWithRevision(
  state: WorkspaceV5,
  expectedRevision: number,
): Promise<PushResult> {
  const unresolvedMedia = collectWorkspaceMediaReferences(state).filter((reference: string) =>
    /^(?:indexeddb-media:\/\/|data:|blob:)/i.test(reference),
  );
  if (unresolvedMedia.length) {
    throw new Error(`工作区仍包含 ${unresolvedMedia.length} 个本地/内嵌媒体引用。当前新同步服务只同步工作区 JSON，不会上传媒体二进制；为避免其他设备出现破图，先在“完整旧版工作台”完成一次媒体云同步，再读取云端版本并拉取云端快照。`);
  }
  const client = await getSupabaseClient();
  if (!client) throw new Error('尚未配置 Supabase。');
  const user = await getSignedInUser();
  if (!user) throw new Error('请先登录 Supabase。');
  const now = new Date().toISOString();

  if (expectedRevision === 0) {
    const { data, error } = await client
      .from(TABLE)
      .insert({ user_id: user.id, state, revision: 1, updated_at: now })
      .select('user_id,state,revision,updated_at')
      .maybeSingle();
    if (error) {
      if (error.code === '23505') return { status: 'conflict', current: await fetchRemoteWorkspace() };
      throw error;
    }
    if (!data) return { status: 'conflict', current: await fetchRemoteWorkspace() };
    return { status: 'saved', revision: Number(data.revision), updatedAt: data.updated_at || now };
  }

  const { data, error } = await client
    .from(TABLE)
    .update({ state, revision: expectedRevision + 1, updated_at: now })
    .eq('user_id', user.id)
    .eq('revision', expectedRevision)
    .select('user_id,state,revision,updated_at')
    .maybeSingle();
  if (error) throw error;
  if (!data) return { status: 'conflict', current: await fetchRemoteWorkspace() };
  return { status: 'saved', revision: Number(data.revision), updatedAt: data.updated_at || now };
}

export async function subscribeToRemoteWorkspace(
  onChange: (revision: number, state?: WorkspaceV5 | null, updatedAt?: string | null) => void,
  onStatus?: (status: string) => void,
): Promise<() => Promise<void>> {
  const client = await getSupabaseClient();
  if (!client) throw new Error('尚未配置 Supabase。');
  const user = await getSignedInUser();
  if (!user) throw new Error('请先登录 Supabase。');
  const channel = client
    .channel(`zhixing-workspace-${user.id}`)
    .on('postgres_changes', {
      event: '*', schema: 'public', table: TABLE, filter: `user_id=eq.${user.id}`,
    }, (payload: unknown) => {
      const row = payload as {
        eventType?: string;
        new?: { revision?: unknown; state?: unknown; updated_at?: unknown } | null;
      };
      if (row.eventType === 'DELETE') {
        onChange(0, null, null);
        return;
      }
      const revision = Number(row.new?.revision);
      if (Number.isSafeInteger(revision) && revision > 0) {
        onChange(
          revision,
          row.new?.state && typeof row.new.state === 'object' ? row.new.state as WorkspaceV5 : null,
          typeof row.new?.updated_at === 'string' ? row.new.updated_at : null,
        );
      }
    })
    .subscribe((status) => { onStatus?.(String(status)); });
  return async () => { await client.removeChannel(channel); };
}
