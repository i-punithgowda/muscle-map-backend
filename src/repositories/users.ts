import { randomUUID } from 'node:crypto';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import type { Executor, Tx } from '../db/client.ts';
import {
  appConfig,
  appState,
  bodyLogs,
  bodyProfile,
  customExercises,
  programmes,
  programmeVersions,
  userBodyProfiles,
  userSettings,
  users,
  workoutSessions,
  type Role,
} from '../db/schema.ts';
import { DEFAULT_SETTINGS, settingsSchema, type TrainingSettings } from '../domain/schemas.ts';
import { env } from '../env.ts';
import { HttpError } from '../http/errors.ts';

type UserRow = typeof users.$inferSelect;

/** What the API exposes about an account (never the password hash). */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  disabled: boolean;
  hasPassword: boolean;
  hasGoogle: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export function toAuthUser(r: UserRow): AuthUser {
  return {
    id: r.id,
    email: r.email,
    name: r.name,
    role: r.role,
    disabled: r.disabled,
    hasPassword: !!r.passwordHash,
    hasGoogle: !!r.googleSub,
    createdAt: r.createdAt.toISOString(),
    lastLoginAt: r.lastLoginAt?.toISOString() ?? null,
  };
}

export async function findUserByEmail(ex: Executor, email: string): Promise<UserRow | null> {
  const [row] = await ex.select().from(users).where(eq(users.email, email.toLowerCase()));
  return row ?? null;
}

export async function findUserById(ex: Executor, id: string): Promise<UserRow | null> {
  const [row] = await ex.select().from(users).where(eq(users.id, id));
  return row ?? null;
}

export async function findUserByGoogleSub(ex: Executor, sub: string): Promise<UserRow | null> {
  const [row] = await ex.select().from(users).where(eq(users.googleSub, sub));
  return row ?? null;
}

/* ---------------- App-wide defaults ---------------- */

export async function getDefaultSettings(ex: Executor): Promise<TrainingSettings> {
  const [row] = await ex.select().from(appConfig).where(eq(appConfig.id, 1));
  const parsed = settingsSchema.safeParse({ ...DEFAULT_SETTINGS, ...row?.defaultSettings });
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

export async function saveDefaultSettings(ex: Executor, settings: TrainingSettings): Promise<void> {
  await ex
    .insert(appConfig)
    .values({ id: 1, defaultSettings: settings })
    .onConflictDoUpdate({ target: appConfig.id, set: { defaultSettings: settings, updatedAt: new Date() } });
}

/* ---------------- Creating accounts ---------------- */

/**
 * The admin is ADMIN_EMAIL when it's set; otherwise the first account created.
 * A new admin claims any data saved before accounts existed.
 */
export async function createUser(
  ex: Executor,
  input: { email: string; name: string; passwordHash?: string; googleSub?: string },
): Promise<UserRow> {
  return ex.transaction(async (tx) => {
    const email = input.email.toLowerCase();
    // Serialise sign-ups so two "first" users can't both become admin.
    await tx.execute(sql`select pg_advisory_xact_lock(4206001)`);
    let role: Role = 'user';
    if (env.ADMIN_EMAIL) role = email === env.ADMIN_EMAIL ? 'admin' : 'user';
    else {
      const [admins] = await tx.select({ n: sql<number>`count(*)::int` }).from(users).where(eq(users.role, 'admin'));
      if (!admins?.n) role = 'admin';
    }
    const [row] = await tx
      .insert(users)
      .values({
        id: randomUUID(),
        email,
        name: input.name.trim(),
        passwordHash: input.passwordHash ?? null,
        googleSub: input.googleSub ?? null,
        role,
      })
      .returning();
    await tx.insert(userSettings).values({ userId: row!.id, settings: await getDefaultSettings(tx) });
    if (role === 'admin') await claimLegacyData(tx, row!.id);
    return row!;
  });
}

/** Gives data saved before accounts existed (user_id NULL, legacy single-row state) to this admin. */
export async function claimLegacyData(tx: Tx, userId: string): Promise<void> {
  for (const table of [programmes, programmeVersions, workoutSessions, customExercises, bodyLogs]) {
    await tx.update(table).set({ userId }).where(isNull(table.userId));
  }
  const [legacy] = await tx.select().from(appState);
  if (legacy) {
    await tx
      .insert(userSettings)
      .values({ userId, activeVersionId: legacy.activeVersionId, settings: legacy.settings })
      .onConflictDoUpdate({
        target: userSettings.userId,
        set: { activeVersionId: legacy.activeVersionId, settings: legacy.settings, updatedAt: new Date() },
      });
    await tx.delete(appState);
  }
  const [profile] = await tx.select().from(bodyProfile);
  if (profile) {
    const values = {
      sex: profile.sex,
      birthYear: profile.birthYear,
      heightCm: profile.heightCm,
      activityLevel: profile.activityLevel,
      bmiScale: profile.bmiScale,
    };
    await tx
      .insert(userBodyProfiles)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: userBodyProfiles.userId, set: { ...values, updatedAt: new Date() } });
    await tx.delete(bodyProfile);
  }
}

/** Startup: make sure ADMIN_EMAIL's account (if it exists) is an admin and owns any unclaimed data. */
export async function ensureConfiguredAdmin(ex: Executor): Promise<void> {
  if (!env.ADMIN_EMAIL) return;
  await ex.transaction(async (tx) => {
    const [row] = await tx.select().from(users).where(eq(users.email, env.ADMIN_EMAIL!));
    if (!row) return;
    if (row.role !== 'admin' || row.disabled) {
      await tx.update(users).set({ role: 'admin', disabled: false }).where(eq(users.id, row.id));
    }
    await claimLegacyData(tx, row.id);
  });
}

/* ---------------- Updating accounts ---------------- */

export async function touchLogin(ex: Executor, id: string): Promise<void> {
  await ex.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, id));
}

export async function setPasswordHash(ex: Executor, id: string, passwordHash: string): Promise<void> {
  await ex.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, id));
}

export async function linkGoogle(ex: Executor, id: string, googleSub: string): Promise<void> {
  await ex.update(users).set({ googleSub, updatedAt: new Date() }).where(eq(users.id, id));
}

export async function renameUser(ex: Executor, id: string, name: string): Promise<void> {
  await ex.update(users).set({ name: name.trim(), updatedAt: new Date() }).where(eq(users.id, id));
}

/** Role / disabled changes by an admin. Never leaves the app without an active admin. */
export async function updateAccount(ex: Executor, id: string, patch: { role?: Role; disabled?: boolean }): Promise<void> {
  await ex.transaction(async (tx) => {
    const target = await findUserById(tx, id);
    if (!target) throw new HttpError(404, 'User not found');
    const losesAdmin = target.role === 'admin' && !target.disabled && (patch.role === 'user' || patch.disabled === true);
    if (losesAdmin) {
      const [others] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(users)
        .where(and(eq(users.role, 'admin'), eq(users.disabled, false), ne(users.id, id)));
      if (!others?.n) throw new HttpError(409, 'There must always be at least one active admin.');
    }
    if (env.ADMIN_EMAIL && target.email === env.ADMIN_EMAIL && losesAdmin) {
      throw new HttpError(409, 'This account is the admin set by ADMIN_EMAIL in the server configuration.');
    }
    await tx.update(users).set({ ...patch, updatedAt: new Date() }).where(eq(users.id, id));
  });
}

/** Deletes the account and, through ON DELETE CASCADE, everything it owns. */
export async function deleteUser(ex: Executor, id: string): Promise<void> {
  await updateAccount(ex, id, { disabled: true }); // runs the last-admin checks
  await ex.delete(users).where(eq(users.id, id));
}
