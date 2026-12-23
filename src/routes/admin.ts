import { Router } from 'express';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.ts';
import { ROLES } from '../db/schema.ts';
import { settingsSchema } from '../domain/schemas.ts';
import { HttpError, parseBody } from '../http/errors.ts';
import { currentUser } from '../auth/middleware.ts';
import { hashPassword } from '../auth/password.ts';
import { endUserSessions } from '../auth/sessions.ts';
import { loadSnapshot } from '../repositories/snapshot.ts';
import {
  deleteUser,
  findUserById,
  getDefaultSettings,
  saveDefaultSettings,
  setPasswordHash,
  toAuthUser,
  updateAccount,
} from '../repositories/users.ts';
import { newPassword } from './auth.ts';

/** Admin-only API (mounted behind requireAdmin). Other users' data is read-only here. */
export const admin = Router();

interface UserStatsRow extends Record<string, unknown> {
  id: string;
  email: string;
  name: string;
  role: string;
  disabled: boolean;
  created_at: string | Date;
  last_login_at: string | Date | null;
  has_password: boolean;
  has_google: boolean;
  workouts: number;
  workouts_7d: number;
  last_workout: string | null;
  programme: string | null;
  weight_kg: number | null;
}

const iso = (v: string | Date | null) => (v == null ? null : new Date(v).toISOString());

/** Every account with activity stats, plus app-wide totals. */
admin.get('/overview', async (_req, res) => {
  const { rows } = await db.execute<UserStatsRow>(sql`
    select u.id, u.email, u.name, u.role, u.disabled, u.created_at, u.last_login_at,
      u.password_hash is not null as has_password,
      u.google_sub is not null as has_google,
      (select count(*)::int from workout_sessions s where s.user_id = u.id and s.status = 'completed') as workouts,
      (select count(*)::int from workout_sessions s
        where s.user_id = u.id and s.status = 'completed' and s.date >= current_date - 6) as workouts_7d,
      (select max(s.date)::text from workout_sessions s where s.user_id = u.id and s.status = 'completed') as last_workout,
      (select p.name || ' · V' || v.number from user_settings us
        join programme_versions v on v.id = us.active_version_id
        join programmes p on p.id = v.programme_id
        where us.user_id = u.id) as programme,
      (select b.weight_kg from body_logs b where b.user_id = u.id and b.weight_kg is not null
        order by b.date desc, b.created_at desc limit 1) as weight_kg
    from users u
    order by u.created_at`);

  const users = rows.map((r) => ({
    id: r.id,
    email: r.email,
    name: r.name,
    role: r.role,
    disabled: r.disabled,
    createdAt: iso(r.created_at),
    lastLoginAt: iso(r.last_login_at),
    hasPassword: r.has_password,
    hasGoogle: r.has_google,
    workouts: r.workouts,
    workouts7d: r.workouts_7d,
    lastWorkout: r.last_workout,
    programme: r.programme,
    weightKg: r.weight_kg,
  }));
  const monthAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
  res.json({
    totals: {
      users: users.length,
      admins: users.filter((u) => u.role === 'admin').length,
      disabled: users.filter((u) => u.disabled).length,
      active7d: users.filter((u) => u.workouts7d > 0).length,
      workouts7d: users.reduce((n, u) => n + u.workouts7d, 0),
      workouts: users.reduce((n, u) => n + u.workouts, 0),
      newUsers30d: users.filter((u) => u.createdAt && Date.parse(u.createdAt) >= monthAgo).length,
    },
    users,
  });
});

/** One user's account and all their data (programmes, sessions, body log, settings). */
admin.get('/users/:id', async (req, res) => {
  const row = await findUserById(db, req.params.id);
  if (!row) throw new HttpError(404, 'User not found');
  res.json({ user: toAuthUser(row), data: await loadSnapshot(db, row.id) });
});

admin.patch('/users/:id', async (req, res) => {
  const patch = parseBody(z.object({ role: z.enum(ROLES).optional(), disabled: z.boolean().optional() }), req);
  if (req.params.id === currentUser(res).id) throw new HttpError(409, "You can't change your own role or disable your own account.");
  await updateAccount(db, req.params.id, patch);
  if (patch.disabled) await endUserSessions(db, req.params.id);
  res.json({ user: toAuthUser((await findUserById(db, req.params.id))!) });
});

/** Sets a new password (e.g. the user forgot theirs) and signs them out everywhere. */
admin.post('/users/:id/password', async (req, res) => {
  const body = parseBody(z.object({ newPassword }), req);
  const row = await findUserById(db, req.params.id);
  if (!row) throw new HttpError(404, 'User not found');
  await setPasswordHash(db, row.id, await hashPassword(body.newPassword));
  await endUserSessions(db, row.id);
  res.status(204).end();
});

admin.delete('/users/:id', async (req, res) => {
  if (req.params.id === currentUser(res).id) throw new HttpError(409, "You can't delete your own account here.");
  if (!(await findUserById(db, req.params.id))) throw new HttpError(404, 'User not found');
  await deleteUser(db, req.params.id);
  res.status(204).end();
});

/* ---------------- App configuration ---------------- */

admin.get('/config', async (_req, res) => {
  res.json({ defaultSettings: await getDefaultSettings(db) });
});

/** Defaults for new accounts. Existing users keep their own settings. */
admin.put('/config', async (req, res) => {
  const body = parseBody(z.object({ defaultSettings: settingsSchema }), req);
  await saveDefaultSettings(db, body.defaultSettings);
  res.status(204).end();
});
