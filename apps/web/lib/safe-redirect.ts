/**
 * Only allow same-site relative paths as post-login destinations.
 *
 * `?next=` is attacker-controlled. Without this, /login?next=//evil.com sends a
 * freshly signed-in user to a look-alike site — a classic phishing assist.
 */
export function safeNext(next: string | null | undefined, fallback = '/'): string {
  if (!next) return fallback;
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  if (/[\u0000-\u001f]/.test(next)) return fallback;
  return next;
}
