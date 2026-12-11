export const MIN_PASSWORD_LENGTH = 8;

/**
 * Preserve intentional spaces in passwords. Only validate length; never trim,
 * normalize, or log a password before sending it to Supabase Auth.
 */
export function validateNewPassword(value) {
  const password = String(value ?? '');
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`新密码至少需要 ${MIN_PASSWORD_LENGTH} 个字符。`);
  }
  return password;
}
