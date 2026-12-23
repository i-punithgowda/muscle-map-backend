import type { ErrorRequestHandler, Request, RequestHandler } from 'express';
import { ZodError, type z } from 'zod';

export class HttpError extends Error {
  readonly status: number;
  readonly details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

/** Validates the JSON body against a schema (400 with field details on failure). */
export function parseBody<S extends z.ZodType>(schema: S, req: Request): z.infer<S> {
  return schema.parse(req.body);
}

/** For PUT /things/:id — the id in the URL must match the id in the body. */
export function assertIdMatches(req: Request, bodyId: string): void {
  if (req.params.id !== bodyId) throw new HttpError(400, `URL id "${req.params.id}" does not match body id "${bodyId}"`);
}

export const notFoundRoute: RequestHandler = (req, _res, next) => {
  next(new HttpError(404, `No route for ${req.method} ${req.originalUrl}`));
};

/** Postgres SQLSTATE codes we turn into client errors. */
const PG_CONFLICTS: Record<string, string> = {
  '23503': 'It references something that does not exist (or is still referenced elsewhere)',
  '23505': 'It conflicts with existing data',
  '23514': 'It breaks a data rule',
};

function pgCode(err: unknown): { code: string; detail?: string } | null {
  // drizzle wraps driver errors (DrizzleQueryError) and keeps the original as `cause`.
  for (let e: unknown = err, depth = 0; e && typeof e === 'object' && depth < 3; e = (e as { cause?: unknown }).cause, depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return { code, detail: (e as { detail?: string }).detail };
  }
  return null;
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'Invalid request',
      issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...(err.details !== undefined && { details: err.details }) });
    return;
  }
  // body-parser errors (malformed JSON, payload too large) carry an HTTP status.
  const status = (err as { status?: unknown }).status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    res.status(status).json({ error: (err as Error).message });
    return;
  }
  const pg = pgCode(err);
  if (pg && PG_CONFLICTS[pg.code]) {
    res.status(409).json({ error: `Could not save: ${PG_CONFLICTS[pg.code]}.`, detail: pg.detail });
    return;
  }

  console.error(`[api] ${req.method} ${req.originalUrl} failed:`, err);
  res.status(500).json({ error: 'Internal server error' });
};
