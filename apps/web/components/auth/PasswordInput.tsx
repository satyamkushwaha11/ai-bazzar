'use client';
import * as React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Input, type InputProps } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { passwordStrength } from '@/lib/password-policy';

/** Password field with a show/hide toggle — fewer typos, fewer reset requests. */
export const PasswordInput = React.forwardRef<HTMLInputElement, Omit<InputProps, 'type'>>(
  ({ className, ...props }, ref) => {
    const [show, setShow] = React.useState(false);
    return (
      <div className="relative">
        <Input ref={ref} type={show ? 'text' : 'password'} className={cn('pr-9', className)} {...props} />
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          className="absolute right-1 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
          aria-label={show ? 'Hide password' : 'Show password'}
          aria-pressed={show}
        >
          {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
    );
  },
);
PasswordInput.displayName = 'PasswordInput';

const LABELS = ['Too short', 'Okay', 'Good', 'Strong'] as const;
const COLORS = ['bg-destructive', 'bg-warning', 'bg-success/70', 'bg-success'] as const;

/** Gentle strength hint under a new-password field. Guidance, never a blocker. */
export function PasswordStrength({ value, problem }: { value: string; problem?: string | null }) {
  if (!value) return null;
  const s = passwordStrength(value);
  return (
    <div className="space-y-1" aria-live="polite">
      <div className="flex gap-1">
        {[0, 1, 2].map((i) => (
          <div key={i} className={cn('h-1 flex-1 rounded-full bg-border', i < Math.max(1, s) && COLORS[s])} />
        ))}
      </div>
      <p className={cn('text-[11px]', problem ? 'text-destructive' : 'text-muted-foreground')}>
        {problem ?? LABELS[s]}
      </p>
    </div>
  );
}
