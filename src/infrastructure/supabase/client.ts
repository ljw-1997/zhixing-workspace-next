import type { SupabaseClient } from '@supabase/supabase-js';
import { readSupabaseConfig } from './config';

let cachedKey = '';
let cachedClient: SupabaseClient | null = null;
let pending: Promise<SupabaseClient> | null = null;
let pendingKey = '';

export async function getSupabaseClient(): Promise<SupabaseClient | null> {
  const config = readSupabaseConfig();
  if (!config.url || !config.publishableKey) return null;
  const cacheKey = `${config.url}|${config.publishableKey}`;
  if (cachedClient && cachedKey === cacheKey) return cachedClient;
  if (pending && pendingKey === cacheKey) return pending;

  cachedKey = cacheKey;
  pendingKey = cacheKey;
  const thisRequest = import('@supabase/supabase-js').then(({ createClient }) => {
    const client = createClient(config.url, config.publishableKey, {
      auth: {
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
      global: { headers: { 'x-client-info': 'zhixing-workspace-next/0.1.0' } },
    });
    if (cachedKey === cacheKey) cachedClient = client;
    return client;
  }).finally(() => {
    if (pendingKey === cacheKey) { pending = null; pendingKey = ''; }
  });
  pending = thisRequest;
  return thisRequest;
}
