import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { router, publicProcedure, protectedProcedure } from '../trpc';
import { hashPassword } from '../../services/password';
import { checkLimit, clientIp, humanWait, ratelimits } from '../../redis';
import { checkResetToken, requestPasswordReset, resetPassword } from '../../services/password-reset';
import { passwordProblem, passwordSchema } from '@/lib/password-policy';
import { Role } from '@repo/db';

const emailSchema = z.string().trim().toLowerCase().email('Enter a valid email').max(254);
const tokenSchema = z.string().min(20).max(128).regex(/^[A-Za-z0-9_-]+$/);

async function limitOrThrow(limiter: Parameters<typeof checkLimit>[0], key: string) {
  const r = await checkLimit(limiter, key);
  if (!r.success) {
    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message: `Too many attempts. Please try again in ${humanWait(r.retryAfter)}.`,
    });
  }
}

export const authRouter = router({
  signup: publicProcedure
    .input(
      z.object({
        name: z.string().trim().min(2, 'Name is too short').max(80),
        email: emailSchema,
        password: passwordSchema,
        role: z.enum(['BUYER', 'SELLER']).default('BUYER'),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      await limitOrThrow(ratelimits.signup, `ip:${clientIp(ctx.headers)}`);

      const problem = passwordProblem(input.password, input.email);
      if (problem) throw new TRPCError({ code: 'BAD_REQUEST', message: problem });

      const exists = await ctx.prisma.user.findFirst({
        where: { email: { equals: input.email, mode: 'insensitive' } },
        select: { id: true },
      });
      // Kept explicit for UX — the user needs to know to sign in instead. The
      // enumeration this allows is bounded by the signup rate limit.
      if (exists) throw new TRPCError({ code: 'CONFLICT', message: 'An account with this email already exists. Try signing in.' });

      const user = await ctx.prisma.user.create({
        data: {
          name: input.name,
          email: input.email,
          passwordHash: hashPassword(input.password),
          role: input.role === 'SELLER' ? Role.SELLER : Role.BUYER,
        },
      });
      if (input.role === 'SELLER') {
        const slug =
          input.name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/(^-|-$)/g, '') +
          '-' +
          user.id.slice(-5);
        await ctx.prisma.seller.create({
          data: { userId: user.id, storeName: input.name, slug, status: 'PENDING' },
        });
      }
      return { ok: true };
    }),

  /**
   * Always answers the same way, whether or not the account exists — the
   * response must not reveal who has an account.
   */
  requestPasswordReset: publicProcedure
    .input(z.object({ email: emailSchema }))
    .mutation(async ({ input, ctx }) => {
      await limitOrThrow(ratelimits.passwordReset, `ip:${clientIp(ctx.headers)}`);
      // Per-email limit fails SILENTLY: throwing here would tell an attacker
      // the address is real (it's being hit) and lets anyone mail-bomb a victim.
      const perEmail = await checkLimit(ratelimits.passwordReset, `email:${input.email}`);
      if (perEmail.success) {
        const user = await ctx.prisma.user.findFirst({
          where: { email: { equals: input.email, mode: 'insensitive' } },
          select: { email: true },
        });
        if (user) await requestPasswordReset(user.email);
      }
      return { ok: true };
    }),

  checkResetToken: publicProcedure
    .input(z.object({ token: z.string().max(256) }))
    .query(async ({ input }) => {
      if (!tokenSchema.safeParse(input.token).success) return { status: 'invalid' as const };
      return { status: await checkResetToken(input.token) };
    }),

  resetPassword: publicProcedure
    .input(z.object({ token: tokenSchema, password: passwordSchema }))
    .mutation(async ({ input, ctx }) => {
      await limitOrThrow(ratelimits.passwordReset, `reset-ip:${clientIp(ctx.headers)}`);
      const problem = passwordProblem(input.password);
      if (problem) throw new TRPCError({ code: 'BAD_REQUEST', message: problem });

      const r = await resetPassword(input.token, input.password);
      if (!r.ok) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message:
            r.reason === 'expired'
              ? 'This reset link has expired. Request a new one — it only takes a moment.'
              : 'This reset link is invalid or was already used. Request a new one.',
        });
      }
      // Returned so the page can sign the user straight in — they just proved
      // they own the inbox.
      return { ok: true, email: r.email };
    }),

  me: protectedProcedure.query(async ({ ctx }) => {
    return ctx.prisma.user.findUnique({
      where: { id: ctx.userId },
      select: { id: true, email: true, name: true, image: true, role: true, phone: true },
    });
  }),
});
