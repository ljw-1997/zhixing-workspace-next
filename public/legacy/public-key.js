/* Browser-safe Supabase API key validation for the V21.2.10 compatibility app. */
(function attachSupabasePublicKeyValidator(root) {
  'use strict';

  function readJwtPayload(token) {
    const segments = token.split('.');
    if (segments.length !== 3 || segments.some((segment) => !segment)) return null;

    try {
      const base64 = segments[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
      const binary = root.atob(padded);
      const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
      const payload = JSON.parse(new TextDecoder().decode(bytes));
      return payload && typeof payload === 'object' && !Array.isArray(payload)
        ? payload
        : null;
    } catch (_) {
      return null;
    }
  }

  function isPublicSupabaseKey(value) {
    const key = String(value || '').trim();
    if (!key) return false;

    if (key.startsWith('sb_publishable_')) {
      return key.length > 'sb_publishable_'.length && !/\s/.test(key);
    }

    if (!key.startsWith('eyJ')) return false;
    return readJwtPayload(key)?.role === 'anon';
  }

  root.ZhixingPublicKey = Object.freeze({ isPublicSupabaseKey: isPublicSupabaseKey });
}(typeof window !== 'undefined' ? window : globalThis));
