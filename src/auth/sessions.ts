import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { and, eq, gt, lt, ne } from 'drizzle-orm';
import type { Executor } from '../db/client.ts';
import { authSessions, users } from '../db/schema.ts';
import { env } from '../env.ts';
import { toAuthUser, type AuthUser } from '../repositories/users.ts';

export const COOKIE_NAME = 'mm_session';
const DAY_MS = 24 * 60 * 60 * 1000;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Starts a sign-in and returns the cookie token (only its hash is stored). */
export async function createSession(ex: Executor, userId: string, userAgent: string | undefined): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await ex.insert(authSessions).values({
    id: hashToken(token),
    userId,
    expiresAt: new Date(Date.now() + env.SESSION_DAYS * DAY_MS),
    userAgent: userAgent?.slice(0, 300) ?? null,
  });
  // Housekeeping: drop this user's expired sessions.
  await ex.delete(authSessions).where(and(eq(authSessions.userId, userId), lt(authSessions.expiresAt, new Date())));
  return token;
}

/** The signed-in user for a token, or null. Sessions are extended when used, so active users stay signed in. */
export async function sessionUser(ex: Executor, token: string): Promise<{ user: AuthUser; sessionId: string } | null> {
  const id = hashToken(token);
  const [row] = await ex
    .select({ session: authSessions, user: users })
    .from(authSessions)
    .innerJoin(users, eq(users.id, authSessions.userId))
    .where(and(eq(authSessions.id, id), gt(authSessions.expiresAt, new Date())));
  if (!row) return null;
  if (row.user.disabled) {
    await ex.delete(authSessions).where(eq(authSessions.userId, row.user.id));
    return null;
  }
  const remaining = row.session.expiresAt.getTime() - Date.now();
  if (remaining < (env.SESSION_DAYS * DAY_MS) / 2) {
    await ex
      .update(authSessions)
      .set({ expiresAt: new Date(Date.now() + env.SESSION_DAYS * DAY_MS) })
      .where(eq(authSessions.id, id));
  }
  return { user: toAuthUser(row.user), sessionId: id };
}

export async function endSession(ex: Executor, token: string): Promise<void> {
  await ex.delete(authSessions).where(eq(authSessions.id, hashToken(token)));
}

/** Signs a user out everywhere (optionally keeping the current browser). */
export async function endUserSessions(ex: Executor, userId: string, keepSessionId?: string): Promise<void> {
  await ex
    .delete(authSessions)
    .where(keepSessionId ? and(eq(authSessions.userId, userId), ne(authSessions.id, keepSessionId)) : eq(authSessions.userId, userId));
}

/* ---------------- Cookie ---------------- */

export function readSessionCookie(req: Request): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE_NAME) return decodeURIComponent(part.slice(i + 1).trim()) || null;
  }
  return null;
}

function cookie(value: string, maxAgeS: number): string {
  return [
    `${COOKIE_NAME}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeS}`,
    ...(env.COOKIE_SECURE ? ['Secure'] : []),
  ].join('; ');
}

export function setSessionCookie(res: Response, token: string): void {
  res.setHeader('Set-Cookie', cookie(token, env.SESSION_DAYS * 24 * 60 * 60));
}

export function clearSessionCookie(res: Response): void {
  res.setHeader('Set-Cookie', cookie('', 0));
}
