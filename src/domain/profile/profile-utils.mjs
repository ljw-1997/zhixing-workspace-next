export const MAX_PROFILE_NAME_CHARS = 30;

export function normalizeProfileName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return name.slice(0, MAX_PROFILE_NAME_CHARS) || '朋友';
}
