import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { Measurements, TrainingSettings } from '../domain/schemas.ts';
import { FOOD_SOURCES, MEALS } from '../domain/schemas.ts';

export const ROLES = ['admin', 'user'] as const;
export type Role = (typeof ROLES)[number];

/*
 * Relational model:
 *   programmes 1─* programme_versions 1─7 programme_days 1─* planned_exercises
 *   workout_sessions 1─* session_exercises 1─* set_logs
 *   custom_exercises, app_state (single row: active version + settings)
 *   body_profile (single row), body_logs (dated weight / body fat / measurements)
 *
 * Accounts (migration 0002): users 1─* auth_sessions; every top-level record
 * (programmes, versions, sessions, custom exercises, body logs) carries user_id,
 * and per-user state lives in user_settings / user_body_profiles. app_config holds
 * the admin's defaults for new accounts. Rows from before accounts existed have
 * user_id NULL until the first admin signs in and claims them (app_state and
 * body_profile are those legacy single-row tables).
 *
 * Sessions deliberately do NOT reference programmes/versions by foreign key: the
 * programme name/version are denormalised onto the session so training history
 * survives programme edits and deletions. Built-in exercises live in the frontend
 * code, so exercise ids are plain text (no FK) as well.
 *
 * Child rows (days, planned exercises, session exercises, set logs) get a serial
 * primary key; the client's own id is kept in client_id and is only unique within
 * its parent.
 */

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

/* ---------------- Accounts ---------------- */

export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    /** Always stored lower-case. */
    email: text('email').notNull(),
    name: text('name').notNull(),
    /** scrypt hash; null for accounts that only sign in with Google. */
    passwordHash: text('password_hash'),
    /** Google account id ("sub" claim) once linked. */
    googleSub: text('google_sub'),
    role: text('role').$type<Role>().notNull().default('user'),
    disabled: boolean('disabled').notNull().default(false),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('users_email_uq').on(t.email),
    uniqueIndex('users_google_sub_uq').on(t.googleSub),
    check('users_role_valid', sql`${t.role} IN ('admin', 'user')`),
  ],
);

/** Signed-in browsers. The id is the SHA-256 of the cookie token, so a database leak doesn't leak sessions. */
export const authSessions = pgTable(
  'auth_sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    userAgent: text('user_agent'),
    createdAt: timestamps.createdAt,
  },
  (t) => [index('auth_sessions_user_idx').on(t.userId)],
);

/** Owner column for top-level records. Null only for data from before accounts, until it's claimed. */
const owner = () => text('user_id').references(() => users.id, { onDelete: 'cascade' });

/* ---------------- Programmes ---------------- */

export const programmes = pgTable('programmes', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  split: text('split'),
  isSample: boolean('is_sample').notNull().default(false),
  userId: owner(),
  ...timestamps,
}, (t) => [index('programmes_user_idx').on(t.userId)]);

export const programmeVersions = pgTable(
  'programme_versions',
  {
    id: text('id').primaryKey(),
    programmeId: text('programme_id')
      .notNull()
      .references(() => programmes.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    notes: text('notes'),
    userId: owner(),
    ...timestamps,
  },
  (t) => [
    index('programme_versions_user_idx').on(t.userId),
    uniqueIndex('programme_versions_programme_number_uq').on(t.programmeId, t.number),
    check('programme_versions_number_positive', sql`${t.number} >= 1`),
  ],
);

export const programmeDays = pgTable(
  'programme_days',
  {
    id: serial('id').primaryKey(),
    versionId: text('version_id')
      .notNull()
      .references(() => programmeVersions.id, { onDelete: 'cascade' }),
    /** 0 = Monday … 6 = Sunday */
    dayIndex: smallint('day_index').notNull(),
    rest: boolean('rest').notNull(),
    name: text('name').notNull(),
    type: text('type').notNull(),
  },
  (t) => [
    uniqueIndex('programme_days_version_day_uq').on(t.versionId, t.dayIndex),
    check('programme_days_day_index_range', sql`${t.dayIndex} BETWEEN 0 AND 6`),
  ],
);

export const plannedExercises = pgTable(
  'planned_exercises',
  {
    id: serial('id').primaryKey(),
    dayId: integer('day_id')
      .notNull()
      .references(() => programmeDays.id, { onDelete: 'cascade' }),
    position: smallint('position').notNull(),
    clientId: text('client_id').notNull(),
    exerciseId: text('exercise_id').notNull(),
    targetSets: smallint('target_sets').notNull(),
    repMin: smallint('rep_min').notNull(),
    repMax: smallint('rep_max').notNull(),
    targetWeightKg: doublePrecision('target_weight_kg'),
  },
  (t) => [index('planned_exercises_day_idx').on(t.dayId)],
);

/* ---------------- Sessions & set logs ---------------- */

export const workoutSessions = pgTable(
  'workout_sessions',
  {
    id: text('id').primaryKey(),
    /** Local calendar date the session belongs to (YYYY-MM-DD). */
    date: date('date', { mode: 'string' }).notNull(),
    name: text('name').notNull(),
    type: text('type').notNull(),
    status: text('status').notNull(),
    // Snapshot of where the session came from (no FKs — history must survive programme changes).
    programmeId: text('programme_id'),
    programmeName: text('programme_name'),
    versionId: text('version_id'),
    versionNumber: integer('version_number'),
    dayIndex: smallint('day_index'),
    notes: text('notes'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    isSample: boolean('is_sample').notNull().default(false),
    userId: owner(),
    ...timestamps,
  },
  (t) => [
    index('workout_sessions_date_idx').on(t.date),
    index('workout_sessions_user_date_idx').on(t.userId, t.date),
    check('workout_sessions_status_valid', sql`${t.status} IN ('in_progress', 'completed')`),
  ],
);

export const sessionExercises = pgTable(
  'session_exercises',
  {
    id: serial('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => workoutSessions.id, { onDelete: 'cascade' }),
    position: smallint('position').notNull(),
    clientId: text('client_id').notNull(),
    exerciseId: text('exercise_id').notNull(),
    // Snapshot of the prescription when the session was created (all null = no target).
    targetSets: smallint('target_sets'),
    targetRepMin: smallint('target_rep_min'),
    targetRepMax: smallint('target_rep_max'),
    targetWeightKg: doublePrecision('target_weight_kg'),
  },
  (t) => [
    index('session_exercises_session_idx').on(t.sessionId),
    index('session_exercises_exercise_idx').on(t.exerciseId),
  ],
);

export const setLogs = pgTable(
  'set_logs',
  {
    id: serial('id').primaryKey(),
    sessionExerciseId: integer('session_exercise_id')
      .notNull()
      .references(() => sessionExercises.id, { onDelete: 'cascade' }),
    position: smallint('position').notNull(),
    clientId: text('client_id').notNull(),
    weightKg: doublePrecision('weight_kg'),
    reps: smallint('reps'),
    completed: boolean('completed').notNull().default(false),
  },
  (t) => [index('set_logs_session_exercise_idx').on(t.sessionExerciseId)],
);

/* ---------------- Exercise definitions ---------------- */

export const customExercises = pgTable('custom_exercises', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  equipment: text('equipment').notNull(),
  primaryMuscles: text('primary_muscles').array().notNull(),
  secondaryMuscles: text('secondary_muscles').array().notNull().default(sql`'{}'::text[]`),
  userId: owner(),
  ...timestamps,
}, (t) => [index('custom_exercises_user_idx').on(t.userId)]);

/* ---------------- Legacy single-user state (claimed by the first admin) ---------------- */

export const appState = pgTable(
  'app_state',
  {
    id: integer('id').primaryKey().default(1),
    schemaVersion: integer('schema_version').notNull().default(2),
    activeVersionId: text('active_version_id').references(() => programmeVersions.id, { onDelete: 'set null' }),
    settings: jsonb('settings').$type<TrainingSettings>().notNull(),
    updatedAt: timestamps.updatedAt,
  },
  (t) => [check('app_state_single_row', sql`${t.id} = 1`)],
);

/* ---------------- Body & progress ---------------- */

/** Calculator inputs (single row). Columns are null until the user fills them in. */
export const bodyProfile = pgTable(
  'body_profile',
  {
    id: integer('id').primaryKey().default(1),
    sex: text('sex'),
    birthYear: smallint('birth_year'),
    heightCm: doublePrecision('height_cm'),
    activityLevel: text('activity_level'),
    bmiScale: text('bmi_scale'),
    updatedAt: timestamps.updatedAt,
  },
  (t) => [
    check('body_profile_single_row', sql`${t.id} = 1`),
    check('body_profile_sex_valid', sql`${t.sex} IS NULL OR ${t.sex} IN ('male', 'female')`),
  ],
);

/** One dated check-in. Measurements are circumferences in cm, keyed by site (neck, waist…). */
export const bodyLogs = pgTable(
  'body_logs',
  {
    id: text('id').primaryKey(),
    date: date('date', { mode: 'string' }).notNull(),
    weightKg: doublePrecision('weight_kg'),
    bodyFatPct: doublePrecision('body_fat_pct'),
    measurements: jsonb('measurements').$type<Measurements>().notNull().default(sql`'{}'::jsonb`),
    notes: text('notes'),
    userId: owner(),
    ...timestamps,
  },
  (t) => [index('body_logs_date_idx').on(t.date), index('body_logs_user_date_idx').on(t.userId, t.date)],
);

/* ---------------- Nutrition ---------------- */

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

/** Nutrition per 100 g, as columns. */
const per100g = () => ({
  kcal: doublePrecision('kcal').notNull(),
  protein: doublePrecision('protein').notNull(),
  carbs: doublePrecision('carbs').notNull(),
  fat: doublePrecision('fat').notNull(),
  fiber: doublePrecision('fiber'),
});

/** Foods a user saved: typed in, or kept from the online database. */
export const foods = pgTable(
  'foods',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    brand: text('brand'),
    ...per100g(),
    servingG: doublePrecision('serving_g'),
    servingLabel: text('serving_label'),
    source: text('source').notNull(),
    barcode: text('barcode'),
    userId: owner(),
    ...timestamps,
  },
  (t) => [index('foods_user_idx').on(t.userId), check('foods_source_valid', sql`${t.source} IN (${inList(FOOD_SOURCES)})`)],
);

/** The food log: one row per food eaten, with its own copy of the nutrition values. */
export const foodEntries = pgTable(
  'food_entries',
  {
    id: text('id').primaryKey(),
    date: date('date', { mode: 'string' }).notNull(),
    meal: text('meal').notNull(),
    name: text('name').notNull(),
    brand: text('brand'),
    ...per100g(),
    grams: doublePrecision('grams').notNull(),
    servingG: doublePrecision('serving_g'),
    servingLabel: text('serving_label'),
    source: text('source').notNull(),
    foodId: text('food_id'),
    barcode: text('barcode'),
    userId: owner(),
    ...timestamps,
  },
  (t) => [
    index('food_entries_user_date_idx').on(t.userId, t.date),
    check('food_entries_meal_valid', sql`${t.meal} IN (${inList(MEALS)})`),
    check('food_entries_source_valid', sql`${t.source} IN (${inList(FOOD_SOURCES)})`),
  ],
);

/** Daily nutrition goals, one row per user. */
export const userNutritionTargets = pgTable('user_nutrition_targets', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  calories: integer('calories'),
  proteinG: integer('protein_g'),
  carbsG: integer('carbs_g'),
  fatG: integer('fat_g'),
  proteinPerKg: doublePrecision('protein_per_kg'),
  fatPct: doublePrecision('fat_pct'),
  updatedAt: timestamps.updatedAt,
});

/* ---------------- Per-user state ---------------- */

/** Active programme version and training settings, one row per user. */
export const userSettings = pgTable('user_settings', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  activeVersionId: text('active_version_id').references(() => programmeVersions.id, { onDelete: 'set null' }),
  settings: jsonb('settings').$type<TrainingSettings>().notNull(),
  updatedAt: timestamps.updatedAt,
});

/** Body calculator inputs, one row per user. */
export const userBodyProfiles = pgTable(
  'user_body_profiles',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    sex: text('sex'),
    birthYear: smallint('birth_year'),
    heightCm: doublePrecision('height_cm'),
    activityLevel: text('activity_level'),
    bmiScale: text('bmi_scale'),
    updatedAt: timestamps.updatedAt,
  },
  (t) => [check('user_body_profiles_sex_valid', sql`${t.sex} IS NULL OR ${t.sex} IN ('male', 'female')`)],
);

/* ---------------- App-wide configuration (admin) ---------------- */

/** Single row. defaultSettings seed every new account's training settings. */
export const appConfig = pgTable(
  'app_config',
  {
    id: integer('id').primaryKey().default(1),
    defaultSettings: jsonb('default_settings').$type<TrainingSettings>().notNull(),
    updatedAt: timestamps.updatedAt,
  },
  (t) => [check('app_config_single_row', sql`${t.id} = 1`)],
);
