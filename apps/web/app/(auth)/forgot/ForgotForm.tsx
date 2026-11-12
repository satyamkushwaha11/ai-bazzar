'use client';
import * as React from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, MailCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { trpc } from '@/lib/trpc/client';

const RESEND_COOLDOWN = 60;

export function ForgotForm() {
  const params = useSearchParams();
  const [email, setEmail] = React.useState(params.get('email') ?? '');
  const [sentTo, setSentTo] = React.useState<string | null>(null);
  const [cooldown, setCooldown] = React.useState(0);
  const request = trpc.auth.requestPasswordReset.useMutation();

  React.useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    const value = email.trim();
    if (!value) return;
    try {
      await request.mutateAsync({ email: value });
      setSentTo(value);
      setCooldown(RESEND_COOLDOWN);
    } catch {
      /* message rendered below from request.error */
    }
  }

  if (sentTo) {
    return (
      <div>
        <div className="mb-4 grid h-11 w-11 place-items-center rounded-full bg-success/15 text-success">
          <MailCheck className="h-5 w-5" />
        </div>
        <h1 className="font-display text-3xl">Check your inbox</h1>
        {/* Same message whether or not the account exists — by design. */}
        <p className="mt-2 text-sm text-muted-foreground">
          If an account exists for <span className="font-medium text-fg">{sentTo}</span>, we&rsquo;ve sent a link to
          reset your password. It works for 30 minutes.
        </p>
        <p className="mt-3 text-xs text-muted-foreground">
          Nothing there? Check spam or promotions, or make sure the email is spelled right.
        </p>
        <div className="mt-6 space-y-2">
          <Button variant="outline" className="w-full" disabled={cooldown > 0 || request.isPending} onClick={() => submit()}>
            {request.isPending ? 'Sending…' : cooldown > 0 ? `Resend link in ${cooldown}s` : 'Resend link'}
          </Button>
          <Button variant="ghost" className="w-full" onClick={() => setSentTo(null)}>
            Use a different email
          </Button>
        </div>
        {request.error && (
          <p role="alert" className="mt-3 text-xs text-destructive">
            {request.error.message}
          </p>
        )}
        <BackToLogin email={sentTo} />
      </div>
    );
  }

  return (
    <div>
      <h1 className="font-display text-3xl">Forgot your password?</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        No problem. Enter your email and we&rsquo;ll send you a link to set a new one.
      </p>
      <form onSubmit={submit} className="mt-6 space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoFocus
            required
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        {request.error && (
          <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {request.error.data?.zodError ? 'Enter a valid email address.' : request.error.message}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" disabled={request.isPending}>
          {request.isPending ? 'Sending link…' : 'Send reset link'}
        </Button>
      </form>
      <BackToLogin email={email} />
    </div>
  );
}

function BackToLogin({ email }: { email: string }) {
  return (
    <p className="mt-6 text-center text-sm">
      <Link
        href={`/login${email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ''}`}
        className="inline-flex items-center gap-1 text-muted-foreground hover:text-fg"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> Back to sign in
      </Link>
    </p>
  );
}
