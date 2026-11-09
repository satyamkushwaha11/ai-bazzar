'use client';
import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/auth/PasswordInput';
import { safeNext } from '@/lib/safe-redirect';

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  // `next` is attacker-controllable — only same-site paths are honoured.
  const next = safeNext(params.get('next'));
  const [email, setEmail] = React.useState(params.get('email') ?? '');
  const [password, setPassword] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const res = await signIn('credentials', { email: email.trim(), password, redirect: false });
    setLoading(false);
    if (res?.error) {
      // Inline, next to the form — a toast vanishes before people read it.
      setError(
        res.code === 'rate_limited'
          ? 'Too many sign-in attempts. Please wait a few minutes and try again — or reset your password.'
          : 'That email and password don’t match. Check for typos, or reset your password.',
      );
      setPassword('');
    } else {
      toast.success('Welcome back');
      router.push(next);
      router.refresh();
    }
  }

  return (
    <div>
      <h1 className="font-display text-3xl">Welcome back</h1>
      <p className="mt-1 text-sm text-muted-foreground">Sign in to continue.</p>
      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate={false}>
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            autoFocus={!email}
            required
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link
              href={`/forgot${email ? `?email=${encodeURIComponent(email.trim())}` : ''}`}
              className="text-xs text-muted-foreground hover:text-fg"
            >
              Forgot password?
            </Link>
          </div>
          <PasswordInput
            id="password"
            autoComplete="current-password"
            autoFocus={!!email}
            required
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" className="w-full" disabled={loading} size="lg">
          {loading ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        New here?{' '}
        <Link href={`/signup?next=${encodeURIComponent(next)}`} className="font-medium text-fg hover:underline">
          Create an account
        </Link>
      </p>
    </div>
  );
}
