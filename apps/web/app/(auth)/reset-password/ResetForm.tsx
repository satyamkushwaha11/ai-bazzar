'use client';
import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { PasswordInput, PasswordStrength } from '@/components/auth/PasswordInput';
import { passwordProblem } from '@/lib/password-policy';
import { trpc } from '@/lib/trpc/client';

export function ResetForm() {
  const router = useRouter();
  const params = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = React.useState('');
  const [confirm, setConfirm] = React.useState('');
  const [touched, setTouched] = React.useState(false);

  // Check the link up front, so nobody types a new password into a dead link.
  const check = trpc.auth.checkResetToken.useQuery({ token }, { enabled: !!token, retry: false, staleTime: Infinity });
  const reset = trpc.auth.resetPassword.useMutation();

  const problem = password ? passwordProblem(password) : null;
  const mismatch = touched && confirm.length > 0 && confirm !== password;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (problem || confirm !== password) return;
    try {
      const r = await reset.mutateAsync({ token, password });
      // They just proved inbox ownership — sign them straight in.
      const res = await signIn('credentials', { email: r.email, password, redirect: false });
      toast.success('Password updated');
      if (res?.error) router.push(`/login?email=${encodeURIComponent(r.email)}`);
      else {
        router.push('/');
        router.refresh();
      }
    } catch {
      /* rendered from reset.error */
    }
  }

  if (!token || check.data?.status === 'invalid' || check.data?.status === 'expired') {
    const expired = check.data?.status === 'expired';
    return (
      <div>
        <h1 className="font-display text-3xl">{expired ? 'This link has expired' : 'This link doesn’t work'}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {expired
            ? 'Reset links last 30 minutes, for your security. Request a fresh one — it only takes a moment.'
            : 'It may have already been used, or been copied incompletely. Request a new link and use the latest email.'}
        </p>
        <Button asChild size="lg" className="mt-6 w-full">
          <Link href="/forgot">Send a new link</Link>
        </Button>
        <p className="mt-4 text-center text-sm">
          <Link href="/login" className="text-muted-foreground hover:text-fg">
            Back to sign in
          </Link>
        </p>
      </div>
    );
  }

  if (check.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-9 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
      </div>
    );
  }

  return (
    <div>
      <h1 className="font-display text-3xl">Set a new password</h1>
      <p className="mt-1 text-sm text-muted-foreground">Pick something you haven&rsquo;t used here before.</p>
      <form onSubmit={onSubmit} className="mt-6 space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="password">New password</Label>
          <PasswordInput
            id="password"
            autoComplete="new-password"
            autoFocus
            required
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <PasswordStrength value={password} problem={problem} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="confirm">Confirm new password</Label>
          <PasswordInput
            id="confirm"
            autoComplete="new-password"
            required
            maxLength={128}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            onBlur={() => setTouched(true)}
            aria-invalid={mismatch}
          />
          {mismatch && <p className="text-[11px] text-destructive">Passwords don&rsquo;t match.</p>}
        </div>
        {reset.error && (
          <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {reset.error.message}{' '}
            {/expired|invalid/i.test(reset.error.message) && (
              <Link href="/forgot" className="font-medium underline">
                Get a new link
              </Link>
            )}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" disabled={reset.isPending || !!problem || !password || !confirm}>
          {reset.isPending ? 'Updating…' : 'Update password & sign in'}
        </Button>
      </form>
    </div>
  );
}
