import type { RequestHandler, Response } from 'express';
import { db } from '../db/client.ts';
import { HttpError } from '../http/errors.ts';
import type { AuthUser } from '../repositories/users.ts';
import { readSessionCookie, sessionUser } from './sessions.ts';

interface Locals {
  user?: AuthUser;
  sessionId?: string;
}

/** Identifies the signed-in user (if any) from the session cookie. */
export const loadUser: RequestHandler = async (req, res, next) => {
  const token = readSessionCookie(req);
  if (token) {
    const found = await sessionUser(db, token);
    if (found) Object.assign(res.locals as Locals, found);
  }
  next();
};

export const requireUser: RequestHandler = (_req, res, next) => {
  if (!(res.locals as Locals).user) throw new HttpError(401, 'Please sign in');
  next();
};

export const requireAdmin: RequestHandler = (_req, res, next) => {
  const user = (res.locals as Locals).user;
  if (!user) throw new HttpError(401, 'Please sign in');
  if (user.role !== 'admin') throw new HttpError(403, 'Admins only');
  next();
};

/** The signed-in user. Only call after requireUser / requireAdmin. */
export function currentUser(res: Response): AuthUser {
  const user = (res.locals as Locals).user;
  if (!user) throw new HttpError(401, 'Please sign in');
  return user;
}

export function currentSessionId(res: Response): string | undefined {
  return (res.locals as Locals).sessionId;
}

/**
 * Writes must be JSON. Browsers can't send a cross-site JSON request without a CORS
 * preflight, so together with SameSite cookies this blocks cross-site request forgery.
 */
export const requireJsonWrites: RequestHandler = (req, _res, next) => {
  const write = req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH';
  if (write && !req.is('application/json')) throw new HttpError(415, 'Send JSON (Content-Type: application/json)');
  next();
};
