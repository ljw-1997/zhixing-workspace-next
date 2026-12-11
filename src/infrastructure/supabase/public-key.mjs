const JWT_SEGMENT_COUNT = 3;

function readJwtPayload(token) {
  const segments = token.split('.');
  if (segments.length !== JWT_SEGMENT_COUNT || segments.some((segment) => !segment)) {
    return null;
  }

  try {
    const base64 = segments[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    return payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload
      : null;
  } catch {
    return null;
  }
}

/**
 * Accept only browser-safe Supabase keys.
 *
 * Modern sb_publishable_ keys are intentionally public. Legacy JWT keys are
 * accepted only when their signed payload declares role="anon"; a service_role
 * JWT has the same "eyJ" prefix and must never be stored in browser config.
 */
export function isPublicSupabaseKey(value) {
  const key = String(value ?? '').trim();
  if (!key) return false;

  if (key.startsWith('sb_publishable_')) {
    return key.length > 'sb_publishable_'.length && !/\s/.test(key);
  }

  if (!key.startsWith('eyJ')) return false;
  const payload = readJwtPayload(key);
  return payload?.role === 'anon';
}
