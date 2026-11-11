'use client';
import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { trpc } from '@/lib/trpc/client';
import { PasswordInput, PasswordStrength } from '@/components/auth/PasswordInput';
import { passwordProblem } from '@/lib/password-policy';
import { safeNext } from '@/lib/safe-redirect';

/**
 * Split out of page.tsx so useSearchParams sits inside a Suspense boundary.
 * Without one, `next build` fails outright at prerender for this route.
 */
export function SignupForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const isSeller = params.get('role') === 'seller';
  const signup = trpc.auth.signup.useMutation();
  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState<React.ReactNode>(null);
  const problem = password ? passwordProblem(password, email) : null;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (problem) return;
    try {
      await signup.mutateAsync({ name, email: email.trim(), password, role: isSeller ? 'SELLER' : 'BUYER' });
    } catch (err) {
      const e = err as { message?: string; data?: { code?: string; zodError?: unknown } };
      if (e.data?.code === 'CONFLICT') {
        setError(
          <>
            An account with this email already exists.{' '}
            <Link href={`/login?email=${encodeURIComponent(email.trim())}&next=${encodeURIComponent(next)}`} className="font-medium underline">
              Sign in
            </Link>{' '}
            or{' '}
            <Link href={`/forgot?email=${encodeURIComponent(email.trim())}`} className="font-medium underline">
              reset your password
            </Link>
            .
          </>,
        );
      } else if (e.data?.zodError) {
        setError('Please check your details — name needs 2+ characters and the email must be valid.');
      } else {
        setError(e.message ?? 'Could not create your account. Please try again.');
      }
      return;
    }
    const res = await signIn('credentials', { email: email.trim(), password, redirect: false });
    toast.success(isSeller ? 'Seller account created — pending approval' : 'Account created — welcome!');
    if (res?.error) {
      router.push(`/login?email=${encodeURIComponent(email.trim())}`);
      return;
    }
    router.push(isSeller ? '/seller' : next);
    router.refresh();
  }

  return (
    <div>
      <h1 className="font-display text-3xl">{isSeller ? 'Become a seller' : 'Create an account'}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {isSeller
          ? 'Set up your store. We approve sellers within 24 hours.'
          : 'It only takes a minute.'}
      </p>
      <form onSubmit={onSubmit} className="mt-6 space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="name">{isSeller ? 'Store name' : 'Full name'}</Label>
          <Input id="name" required autoComplete={isSeller ? 'organization' : 'name'} minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" inputMode="email" required maxLength={254} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="password">Password</Label>
          <PasswordInput id="password" required minLength={8} maxLength={128} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <PasswordStrength value={password} problem={problem} />
        </div>
        {error && (
          <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" className="w-full" size="lg" disabled={signup.isPending || !!problem}>
          {signup.isPending ? 'Creating…' : isSeller ? 'Create seller account' : 'Create account'}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already have an account?{' '}
        <Link href={`/login?next=${encodeURIComponent(next)}`} className="font-medium text-fg hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}
