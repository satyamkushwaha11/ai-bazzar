import NextAuth, { CredentialsSignin, type DefaultSession } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { PrismaAdapter } from '@auth/prisma-adapter';
import { z } from 'zod';
import { prisma } from './db';
import { Role } from '@repo/db';
import { hashPassword, verifyPassword } from './services/password';
import { checkLimit, clientIp, ratelimits } from './redis';

declare module 'next-auth' {
  interface Session {
    user: {
      id: string;
      role: Role;
    } & DefaultSession['user'];
  }
  interface User {
    role?: Role;
  }
}

const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(128),
});

/**
 * Surfaced to the client as `res.code`, so the form can say "too many attempts,
 * wait a few minutes" instead of a misleading "wrong password".
 */
class RateLimitedSignin extends CredentialsSignin {
  override code = 'rate_limited';
}

/**
 * Verified against when the email doesn't exist, so "no such user" and "wrong
 * password" take the same time. Without it, response timing alone reveals
 * which emails have accounts.
 */
const DUMMY_HASH = hashPassword('timing-equaliser-not-a-real-password');

/**
 * Email + password only. Google sign-in was removed deliberately; accounts that
 * were created through Google have no password and can set one through
 * "Forgot password" (see services/password-reset.ts).
 */
export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: PrismaAdapter(prisma),
  pages: { signIn: '/login', error: '/login' },
  trustHost: true,
  // 7 days rather than Auth.js's 30: a stolen JWT can't be revoked server-side,
  // so a shorter life bounds the damage. Active users are re-issued silently.
  session: { strategy: 'jwt', maxAge: 7 * 24 * 3600, updateAge: 24 * 3600 },
  providers: [
    Credentials({
      name: 'Email & Password',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      authorize: async (raw, request) => {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) return null;
        const { email, password } = parsed.data;

        /*
         * Two buckets: per IP stops one machine spraying many accounts; per
         * email stops a botnet grinding one account from many IPs.
         */
        const ip = request instanceof Request ? clientIp(request.headers) : 'unknown';
        const [byIp, byEmail] = await Promise.all([
          checkLimit(ratelimits.login, `ip:${ip}`),
          checkLimit(ratelimits.login, `email:${email}`),
        ]);
        if (!byIp.success || !byEmail.success) throw new RateLimitedSignin();

        // Case-insensitive: older accounts may have been stored mixed-case.
        const user = await prisma.user.findFirst({
          where: { email: { equals: email, mode: 'insensitive' } },
        });
        const ok = verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
        if (!user?.passwordHash || !ok) return null;
        return { id: user.id, email: user.email, name: user.name, image: user.image, role: user.role };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user, trigger }) {
      if (user) {
        token.id = user.id;
        token.role = (user as { role?: Role }).role ?? Role.BUYER;
      }
      if (trigger === 'update' && token.id) {
        const fresh = await prisma.user.findUnique({ where: { id: token.id as string } });
        if (fresh) token.role = fresh.role;
      }
      return token;
    },
    async session({ session, token }) {
      if (token.id) session.user.id = token.id as string;
      if (token.role) session.user.role = token.role as Role;
      return session;
    },
  },
});
