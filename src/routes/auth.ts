import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { db } from '../db/client.ts';
import { env } from '../env.ts';
import { HttpError, parseBody } from '../http/errors.ts';
import { verifyGoogleIdToken } from '../auth/google.ts';
import { currentSessionId, currentUser, requireUser } from '../auth/middleware.ts';
import { dummyHash, hashPassword, verifyPassword } from '../auth/password.ts';
import { rateLimiter } from '../auth/rateLimit.ts';
import { clearSessionCookie, createSession, endSession, endUserSessions, readSessionCookie, setSessionCookie } from '../auth/sessions.ts';
import {
  createUser,
  findUserByEmail,
  findUserByGoogleSub,
  findUserById,
  linkGoogle,
  renameUser,
  setPasswordHash,
  toAuthUser,
  touchLogin,
} from '../repositories/users.ts';

export const auth = Router();

const email = z.email('Enter a valid email address').max(254).transform((v) => v.trim().toLowerCase());
export const newPassword = z.string().min(8, 'Use at least 8 characters').max(200, 'Use at most 200 characters');
const name = z.string().trim().min(1, 'Enter your name').max(80);

// Password guessing: per account+IP, and per IP overall.
const loginByAccount = rateLimiter(8, 15 * 60_000);
const loginByIp = rateLimiter(60, 15 * 60_000);
const signupByIp = rateLimiter(20, 60 * 60_000);

function limit(limiter: ReturnType<typeof rateLimiter>, key: string) {
  const wait = limiter.hit(key);
  if (wait) throw new HttpError(429, `Too many attempts. Try again in ${Math.ceil(wait / 60)} min.`);
}

async function startSession(req: Request, res: Response, userId: string) {
  const token = await createSession(db, userId, req.get('user-agent'));
  setSessionCookie(res, token);
  await touchLogin(db, userId);
  const row = await findUserById(db, userId);
  return toAuthUser(row!);
}

/** What the sign-in screen should offer. */
auth.get('/config', (_req, res) => {
  res.json({ googleClientId: env.GOOGLE_CLIENT_ID ?? null, signup: true });
});

/** Who is signed in: `{ user: null }` when nobody is (not an error for the sign-in screen). */
auth.get('/me', (_req, res) => {
  res.json({ user: (res.locals as { user?: unknown }).user ?? null });
});

auth.post('/register', async (req, res) => {
  limit(signupByIp, req.ip ?? '');
  const body = parseBody(z.object({ name, email, password: newPassword }), req);
  if (await findUserByEmail(db, body.email)) {
    throw new HttpError(409, 'An account with this email already exists. Sign in instead.');
  }
  const user = await createUser(db, { email: body.email, name: body.name, passwordHash: await hashPassword(body.password) });
  res.status(201).json({ user: await startSession(req, res, user.id) });
});

auth.post('/login', async (req, res) => {
  const body = parseBody(z.object({ email, password: z.string().min(1).max(200) }), req);
  limit(loginByIp, req.ip ?? '');
  const key = `${req.ip}|${body.email}`;
  limit(loginByAccount, key);
  const user = await findUserByEmail(db, body.email);
  // Always run one hash check so response time doesn't reveal whether the email exists.
  const ok = await verifyPassword(body.password, user?.passwordHash ?? (await dummyHash()));
  if (!user || !user.passwordHash || !ok) {
    throw new HttpError(
      401,
      user && !user.passwordHash ? 'This account signs in with Google. Use “Continue with Google”.' : 'Incorrect email or password.',
    );
  }
  if (user.disabled) throw new HttpError(403, 'This account has been disabled. Contact your admin.');
  loginByAccount.reset(key);
  res.json({ user: await startSession(req, res, user.id) });
});

auth.post('/google', async (req, res) => {
  if (!env.GOOGLE_CLIENT_ID) throw new HttpError(404, 'Google sign-in is not set up on this server.');
  limit(loginByIp, req.ip ?? '');
  const { credential } = parseBody(z.object({ credential: z.string().min(20).max(5000) }), req);
  const identity = await verifyGoogleIdToken(credential, env.GOOGLE_CLIENT_ID);

  let user = await findUserByGoogleSub(db, identity.sub);
  if (!user) {
    // Google has verified this address, so an existing email account can be linked to it.
    const byEmail = await findUserByEmail(db, identity.email);
    if (byEmail) {
      await linkGoogle(db, byEmail.id, identity.sub);
      user = byEmail;
    } else {
      user = await createUser(db, { email: identity.email, name: identity.name, googleSub: identity.sub });
    }
  }
  if (user.disabled) throw new HttpError(403, 'This account has been disabled. Contact your admin.');
  res.json({ user: await startSession(req, res, user.id) });
});

auth.post('/logout', async (req, res) => {
  const token = readSessionCookie(req);
  if (token) await endSession(db, token);
  clearSessionCookie(res);
  res.status(204).end();
});

auth.patch('/me', requireUser, async (req, res) => {
  const body = parseBody(z.object({ name }), req);
  const me = currentUser(res);
  await renameUser(db, me.id, body.name);
  res.json({ user: toAuthUser((await findUserById(db, me.id))!) });
});

/** Change (or, for Google-only accounts, add) a password. Signs out other browsers. */
auth.post('/password', requireUser, async (req, res) => {
  const body = parseBody(z.object({ currentPassword: z.string().max(200).optional(), newPassword }), req);
  const me = currentUser(res);
  const row = (await findUserById(db, me.id))!;
  if (row.passwordHash) {
    limit(loginByAccount, `${req.ip}|${row.email}`);
    if (!body.currentPassword || !(await verifyPassword(body.currentPassword, row.passwordHash))) {
      throw new HttpError(400, 'Your current password is incorrect.');
    }
  }
  await setPasswordHash(db, me.id, await hashPassword(body.newPassword));
  await endUserSessions(db, me.id, currentSessionId(res));
  res.status(204).end();
});
