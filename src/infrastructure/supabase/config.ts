export interface SupabaseRuntimeConfig {
  url: string;
  publishableKey: string;
}

const CONFIG_KEY = 'zhixing-workspace-next.supabase-config.v1';
// Shared with the bundled V21.2.10 compatibility app so Auth and private-media
// sync can use the same project and browser session.
const LEGACY_CONFIG_KEY = 'embedded-learning-hub-supabase-config-v1';
const DISABLED_KEY = 'zhixing-workspace-next.supabase-config-disabled.v1';

function isPublicKey(value: string): boolean {
  const key = value.trim();
  if (!key) return false;
  if (/service_role|sb_secret_/i.test(key)) return false;
  return key.startsWith('sb_publishable_') || key.startsWith('eyJ');
}

export function readSupabaseConfig(): SupabaseRuntimeConfig {
  try { if (localStorage.getItem(DISABLED_KEY) === '1') return { url: '', publishableKey: '' }; } catch { /* ignore unavailable storage */ }
  let saved: Partial<SupabaseRuntimeConfig> = {};
  try {
    const current = localStorage.getItem(CONFIG_KEY);
    const legacy = localStorage.getItem(LEGACY_CONFIG_KEY);
    saved = JSON.parse(current || legacy || '{}') as Partial<SupabaseRuntimeConfig>;
  } catch {
    // A malformed optional config must not prevent offline startup.
  }
  const url = String(saved.url || import.meta.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const publishableKey = String(saved.publishableKey || (saved as Partial<SupabaseRuntimeConfig> & { anonKey?: string }).anonKey || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '').trim();
  return { url, publishableKey: isPublicKey(publishableKey) ? publishableKey : '' };
}

export function saveSupabaseConfig(config: SupabaseRuntimeConfig): void {
  const url = config.url.trim().replace(/\/+$/, '');
  const publishableKey = config.publishableKey.trim();
  if (!url) throw new Error('请输入 Supabase Project URL。');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost') {
    throw new Error('Supabase URL 必须使用 HTTPS。');
  }
  if (!isPublicKey(publishableKey)) {
    throw new Error('只能填写 sb_publishable_ 公钥或旧版 anon JWT；禁止填写 service_role / sb_secret_ 密钥。');
  }
  const value = JSON.stringify({ url, publishableKey });
  localStorage.removeItem(DISABLED_KEY);
  localStorage.setItem(CONFIG_KEY, value);
  // Keep the legacy app's sync client configured too; both clients use the same
  // Supabase auth token storage and private Storage bucket.
  localStorage.setItem(LEGACY_CONFIG_KEY, value);
}

export function clearSupabaseConfig(): void {
  localStorage.removeItem(CONFIG_KEY);
  localStorage.removeItem(LEGACY_CONFIG_KEY);
  localStorage.setItem(DISABLED_KEY, '1');
}

export function hasSupabaseConfig(): boolean {
  const config = readSupabaseConfig();
  return Boolean(config.url && config.publishableKey);
}
