import { Router } from 'express';
import type { Response } from 'express';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.ts';
import {
  appDataSchema,
  bodyLogSchema,
  bodyProfileSchema,
  exerciseSchema,
  foodEntrySchema,
  foodSchema,
  nutritionTargetsSchema,
  programmeSchema,
  programmeVersionSchema,
  SESSION_STATUSES,
  sessionSchema,
  stateSchema,
} from '../domain/schemas.ts';
import { assertIdMatches, HttpError, parseBody } from '../http/errors.ts';
import { deleteExercise, listExercises, saveExercise } from '../repositories/exercises.ts';
import {
  deleteProgramme,
  deleteVersion,
  getProgramme,
  getVersion,
  listProgrammes,
  listVersions,
  saveProgramme,
  saveVersion,
} from '../repositories/programmes.ts';
import { deleteSession, getSession, listSessions, saveSession } from '../repositories/sessions.ts';
import { clearSnapshot, loadSnapshot, replaceSnapshot } from '../repositories/snapshot.ts';
import { getState, saveState } from '../repositories/state.ts';
import { deleteBodyLog, getBodyProfile, listBodyLogs, saveBodyLog, saveBodyProfile } from '../repositories/body.ts';
import { getDefaultSettings } from '../repositories/users.ts';
import {
  deleteFood,
  deleteFoodEntry,
  getNutritionTargets,
  listFoodEntries,
  listFoods,
  saveFood,
  saveFoodEntry,
  saveNutritionTargets,
} from '../repositories/nutrition.ts';
import { searchFoods } from '../nutrition/openFoodFacts.ts';
import { rateLimiter } from '../auth/rateLimit.ts';
import { currentUser, loadUser, requireAdmin, requireJsonWrites, requireUser } from '../auth/middleware.ts';
import { admin } from './admin.ts';
import { auth } from './auth.ts';

/*
 * REST API. Everything except /health and /auth needs a signed-in user, and every
 * data route reads and writes only that user's records. Writes are idempotent:
 * PUT /things/:id creates or fully replaces, DELETE succeeds (204) whether or not
 * the thing existed, so clients can retry safely.
 */
export const api = Router();

api.use(loadUser);
api.use(requireJsonWrites);

/* ---------------- Health ---------------- */

api.get('/health', async (_req, res) => {
  try {
    await db.execute(sql`select 1`);
    res.json({ ok: true, database: 'up' });
  } catch {
    res.status(503).json({ ok: false, database: 'down' });
  }
});

/* ---------------- Accounts & admin ---------------- */

api.use('/auth', auth);
api.use('/admin', requireAdmin, admin);

/* ---------------- Your data (signed in) ---------------- */

api.use(requireUser);
const me = (res: Response) => currentUser(res).id;

/** The admin's defaults for training settings (for "reset to defaults"). */
api.get('/config/defaults', async (_req, res) => {
  res.json({ settings: await getDefaultSettings(db) });
});

/** Everything at once. */
api.get('/data', async (_req, res) => {
  res.json({ data: await loadSnapshot(db, me(res)) });
});

/** Replace all of your data (import / reset / catching up after offline use). */
api.put('/data', async (req, res) => {
  await replaceSnapshot(db, me(res), parseBody(appDataSchema, req));
  res.status(204).end();
});

/** Delete all of your data (the account stays). */
api.delete('/data', async (_req, res) => {
  await clearSnapshot(db, me(res));
  res.status(204).end();
});

/* ---------------- Active version + settings ---------------- */

api.get('/state', async (_req, res) => {
  const state = await getState(db, me(res));
  if (!state) throw new HttpError(404, 'No data has been saved yet');
  res.json(state);
});

api.put('/state', async (req, res) => {
  await saveState(db, me(res), parseBody(stateSchema, req));
  res.status(204).end();
});

/* ---------------- Sessions ---------------- */

const sessionQuery = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  status: z.enum(SESSION_STATUSES).optional(),
});

api.get('/sessions', async (req, res) => {
  res.json(await listSessions(db, me(res), sessionQuery.parse(req.query)));
});

api.get('/sessions/:id', async (req, res) => {
  const session = await getSession(db, me(res), req.params.id);
  if (!session) throw new HttpError(404, 'Session not found');
  res.json(session);
});

api.put('/sessions/:id', async (req, res) => {
  const session = parseBody(sessionSchema, req);
  assertIdMatches(req, session.id);
  await saveSession(db, me(res), session);
  res.status(204).end();
});

api.delete('/sessions/:id', async (req, res) => {
  await deleteSession(db, me(res), req.params.id);
  res.status(204).end();
});

/* ---------------- Programmes & versions ---------------- */

api.get('/programmes', async (_req, res) => {
  res.json(await listProgrammes(db, me(res)));
});

api.get('/programmes/:id', async (req, res) => {
  const programme = await getProgramme(db, me(res), req.params.id);
  if (!programme) throw new HttpError(404, 'Programme not found');
  res.json({ ...programme, versions: await listVersions(db, me(res), { programmeId: programme.id }) });
});

api.put('/programmes/:id', async (req, res) => {
  const programme = parseBody(programmeSchema, req);
  assertIdMatches(req, programme.id);
  await saveProgramme(db, me(res), programme);
  res.status(204).end();
});

/** Also deletes its versions. Logged sessions are kept. */
api.delete('/programmes/:id', async (req, res) => {
  await deleteProgramme(db, me(res), req.params.id);
  res.status(204).end();
});

api.get('/programme-versions', async (req, res) => {
  const { programmeId } = z.object({ programmeId: z.string().optional() }).parse(req.query);
  res.json(await listVersions(db, me(res), { programmeId }));
});

api.get('/programme-versions/:id', async (req, res) => {
  const version = await getVersion(db, me(res), req.params.id);
  if (!version) throw new HttpError(404, 'Programme version not found');
  res.json(version);
});

api.put('/programme-versions/:id', async (req, res) => {
  const version = parseBody(programmeVersionSchema, req);
  assertIdMatches(req, version.id);
  await saveVersion(db, me(res), version);
  res.status(204).end();
});

api.delete('/programme-versions/:id', async (req, res) => {
  await deleteVersion(db, me(res), req.params.id);
  res.status(204).end();
});

/* ---------------- Custom exercises ---------------- */

api.get('/exercises', async (_req, res) => {
  res.json(await listExercises(db, me(res)));
});

api.put('/exercises/:id', async (req, res) => {
  const exercise = parseBody(exerciseSchema, req);
  assertIdMatches(req, exercise.id);
  await saveExercise(db, me(res), exercise);
  res.status(204).end();
});

api.delete('/exercises/:id', async (req, res) => {
  await deleteExercise(db, me(res), req.params.id);
  res.status(204).end();
});

/* ---------------- Body & progress ---------------- */

api.get('/body-profile', async (_req, res) => {
  res.json(await getBodyProfile(db, me(res)));
});

api.put('/body-profile', async (req, res) => {
  await saveBodyProfile(db, me(res), parseBody(bodyProfileSchema, req));
  res.status(204).end();
});

api.get('/body-logs', async (_req, res) => {
  res.json(await listBodyLogs(db, me(res)));
});

api.put('/body-logs/:id', async (req, res) => {
  const log = parseBody(bodyLogSchema, req);
  assertIdMatches(req, log.id);
  await saveBodyLog(db, me(res), log);
  res.status(204).end();
});

api.delete('/body-logs/:id', async (req, res) => {
  await deleteBodyLog(db, me(res), req.params.id);
  res.status(204).end();
});

/* ---------------- Nutrition ---------------- */

/** Food database search (Open Food Facts). Limited per account to stay within the database's fair-use limits. */
const foodSearchLimit = rateLimiter(30, 60_000);

api.get('/food-search', async (req, res) => {
  const { q } = z.object({ q: z.string().trim().min(2, 'Type at least 2 characters').max(100) }).parse(req.query);
  const wait = foodSearchLimit.hit(me(res));
  if (wait) throw new HttpError(429, `Too many searches. Try again in ${wait} s.`);
  res.json({ results: await searchFoods(q) });
});

api.get('/foods', async (_req, res) => {
  res.json(await listFoods(db, me(res)));
});

api.put('/foods/:id', async (req, res) => {
  const food = parseBody(foodSchema, req);
  assertIdMatches(req, food.id);
  await saveFood(db, me(res), food);
  res.status(204).end();
});

api.delete('/foods/:id', async (req, res) => {
  await deleteFood(db, me(res), req.params.id);
  res.status(204).end();
});

api.get('/food-entries', async (req, res) => {
  const range = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() }).parse(req.query);
  res.json(await listFoodEntries(db, me(res), range));
});

api.put('/food-entries/:id', async (req, res) => {
  const entry = parseBody(foodEntrySchema, req);
  assertIdMatches(req, entry.id);
  await saveFoodEntry(db, me(res), entry);
  res.status(204).end();
});

api.delete('/food-entries/:id', async (req, res) => {
  await deleteFoodEntry(db, me(res), req.params.id);
  res.status(204).end();
});

api.get('/nutrition-targets', async (_req, res) => {
  res.json(await getNutritionTargets(db, me(res)));
});

api.put('/nutrition-targets', async (req, res) => {
  await saveNutritionTargets(db, me(res), parseBody(nutritionTargetsSchema, req));
  res.status(204).end();
});
