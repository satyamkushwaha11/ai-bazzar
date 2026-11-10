import { Resend } from 'resend';

const apiKey = process.env.RESEND_API_KEY?.trim();
const from = process.env.EMAIL_FROM?.trim() || 'AI Bazaar <onboarding@resend.dev>';

const resend = (() => {
  if (!apiKey) return null;
  try {
    return new Resend(apiKey);
  } catch (err) {
    console.warn('[email] could not initialise Resend, email DISABLED:', err);
    return null;
  }
})();

export const emailEnabled = !!resend;

interface Mail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/**
 * Send transactional mail. Degrades like every other optional integration:
 * without RESEND_API_KEY, development logs the message (so the reset link is
 * usable locally) and production logs a warning — never the link itself, since
 * production logs are read by more people than the account owner.
 */
export async function sendMail(mail: Mail): Promise<boolean> {
  if (!resend) {
    if (process.env.NODE_ENV !== 'production') {
      console.info(`\n[email:dev] To: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}\n`);
    } else {
      console.warn('[email] RESEND_API_KEY not set — email to a user was NOT sent:', mail.subject);
    }
    return false;
  }
  try {
    const { error } = await resend.emails.send({ from, ...mail });
    if (error) {
      console.error('[email] send failed', error);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[email] send threw', err);
    return false;
  }
}

/**
 * Absolute base URL for links in emails.
 *
 * Deliberately NOT derived from the request's Host header in production: an
 * attacker could request a reset for a victim with `Host: evil.com` and the
 * victim's email would carry a genuine token to the attacker's site
 * ("password reset poisoning").
 */
export function appBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim() || process.env.AUTH_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return 'http://localhost:3000';
}
