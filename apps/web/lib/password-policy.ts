import { z } from 'zod';

/**
 * One password rule for signup, reset and the client-side hints, so the form
 * can never accept something the server then rejects.
 *
 * Follows NIST 800-63B rather than "1 upper, 1 symbol" rules: length matters,
 * composition rules mostly produce "Password1!". We block the obvious
 * worst-offenders instead, which costs a real user nothing.
 */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

const COMMON = new Set([
  'password', 'password1', 'password123', '12345678', '123456789', '1234567890', 'qwerty123',
  'qwertyuiop', '11111111', '00000000', 'iloveyou', 'abcd1234', 'abc12345', 'welcome1',
  'letmein1', 'admin123', 'india123', 'aibazaar', 'passw0rd', 'sunshine', 'football',
]);

export function passwordProblem(pw: string, email?: string): string | null {
  if (pw.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (pw.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  const lower = pw.toLowerCase();
  if (COMMON.has(lower)) return 'That password is too common — try something more unique.';
  if (/^(.)\1+$/.test(pw)) return "Avoid repeating a single character.";
  const local = email?.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && lower.includes(local)) return "Don't include your email in your password.";
  return null;
}

/** Rough strength for the meter: 0 weak … 3 strong. Guidance only, not a gate. */
export function passwordStrength(pw: string): 0 | 1 | 2 | 3 {
  if (pw.length < PASSWORD_MIN) return 0;
  let score = 0;
  if (pw.length >= 12) score += 1;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (classes >= 3) score += 1;
  if (pw.length >= 16 || (pw.length >= 12 && classes >= 3)) score += 1;
  return Math.min(3, Math.max(1, score)) as 1 | 2 | 3;
}

export const passwordSchema = z.string().min(PASSWORD_MIN).max(PASSWORD_MAX);
