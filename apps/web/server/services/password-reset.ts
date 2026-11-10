import { createHash, randomBytes } from 'node:crypto';
import { prisma } from '../db';
import { hashPassword } from './password';
import { appBaseUrl, sendMail } from './email';

/**
 * Password reset, on the existing VerificationToken table (Auth.js only uses it
 * for magic links, which this app doesn't enable).
 *
 *  - The emailed token is 32 random bytes; only its SHA-256 is stored, so a
 *    database leak doesn't hand out working reset links.
 *  - 30-minute expiry, single use, and requesting a new link voids older ones.
 *  - The caller never learns whether the email exists (no account enumeration).
 */
const TTL_MS = 30 * 60_000;
const PREFIX = 'pwreset:';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export async function requestPasswordReset(email: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, name: true } });
  if (!user) return; // Same response either way — see router.

  const raw = randomBytes(32).toString('base64url');
  const identifier = `${PREFIX}${user.id}`;

  await prisma.$transaction([
    prisma.verificationToken.deleteMany({ where: { identifier } }),
    prisma.verificationToken.create({
      data: { identifier, token: sha256(raw), expires: new Date(Date.now() + TTL_MS) },
    }),
  ]);

  const link = `${appBaseUrl()}/reset-password?token=${raw}`;
  const hi = user.name ? `Hi ${user.name.split(' ')[0]},` : 'Hi,';
  await sendMail({
    to: email,
    subject: 'Reset your AI Bazaar password',
    text: `${hi}\n\nSomeone (hopefully you) asked to reset your AI Bazaar password. Use this link within 30 minutes:\n\n${link}\n\nIf you didn't ask for this, you can ignore this email — your password won't change.\n\n— AI Bazaar`,
    html: `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#111;max-width:480px">
<p>${escapeHtml(hi)}</p>
<p>Someone (hopefully you) asked to reset your AI Bazaar password. This link works for 30 minutes:</p>
<p><a href="${link}" style="display:inline-block;background:#111;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Reset password</a></p>
<p style="color:#666;font-size:13px">If you didn't ask for this, ignore this email — your password won't change.</p>
</div>`,
  });
}

export type ResetResult = { ok: true; email: string } | { ok: false; reason: 'invalid' | 'expired' };

/** Check a token without consuming it — lets the page say "link expired" up front. */
export async function checkResetToken(raw: string): Promise<'valid' | 'invalid' | 'expired'> {
  const row = await prisma.verificationToken.findUnique({ where: { token: sha256(raw) } });
  if (!row || !row.identifier.startsWith(PREFIX)) return 'invalid';
  return row.expires < new Date() ? 'expired' : 'valid';
}

export async function resetPassword(raw: string, newPassword: string): Promise<ResetResult> {
  const row = await prisma.verificationToken.findUnique({ where: { token: sha256(raw) } });
  if (!row || !row.identifier.startsWith(PREFIX)) return { ok: false, reason: 'invalid' };
  if (row.expires < new Date()) {
    await prisma.verificationToken.deleteMany({ where: { token: row.token } });
    return { ok: false, reason: 'expired' };
  }

  const userId = row.identifier.slice(PREFIX.length);
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user) return { ok: false, reason: 'invalid' };

  // Consume every outstanding reset token for this user in the same
  // transaction as the password write, so a link can't be replayed.
  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      // A reset proves control of the inbox, so it also verifies the email.
      data: { passwordHash: hashPassword(newPassword), emailVerified: new Date() },
    }),
    prisma.verificationToken.deleteMany({ where: { identifier: row.identifier } }),
  ]);

  return { ok: true, email: user.email };
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
