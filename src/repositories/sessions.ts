import { and, asc, eq, gte, inArray, lte, type SQL } from 'drizzle-orm';
import type { Executor, Tx } from '../db/client.ts';
import { sessionExercises, setLogs, workoutSessions } from '../db/schema.ts';
import type { SessionExercise, SetLog, WorkoutSession } from '../domain/schemas.ts';
import { assertOwnedWrite, groupBy } from './util.ts';

type SessionRow = typeof workoutSessions.$inferSelect;
type ExerciseRow = typeof sessionExercises.$inferSelect;
type SetRow = typeof setLogs.$inferSelect;

export interface SessionFilter {
  from?: string;
  to?: string;
  status?: WorkoutSession['status'];
}

/* ---------------- Reads ---------------- */

export async function listSessions(ex: Executor, userId: string, filter: SessionFilter = {}): Promise<WorkoutSession[]> {
  const conds: SQL[] = [eq(workoutSessions.userId, userId)];
  if (filter.from) conds.push(gte(workoutSessions.date, filter.from));
  if (filter.to) conds.push(lte(workoutSessions.date, filter.to));
  if (filter.status) conds.push(eq(workoutSessions.status, filter.status));
  const scope = and(...conds)!;
  const rows = await ex.select().from(workoutSessions).where(scope).orderBy(asc(workoutSessions.date), asc(workoutSessions.createdAt));
  return hydrate(ex, rows, scope);
}

export async function getSession(ex: Executor, userId: string, id: string): Promise<WorkoutSession | null> {
  const scope = and(eq(workoutSessions.id, id), eq(workoutSessions.userId, userId))!;
  const rows = await ex.select().from(workoutSessions).where(scope);
  const [session] = await hydrate(ex, rows, scope);
  return session ?? null;
}

/** Loads the exercises and sets of the sessions matching `scope` (subqueries, so no huge IN lists). */
async function hydrate(ex: Executor, rows: SessionRow[], scope: SQL): Promise<WorkoutSession[]> {
  if (rows.length === 0) return [];
  const sessionIds = ex.select({ id: workoutSessions.id }).from(workoutSessions).where(scope);

  const exerciseRows = await ex
    .select()
    .from(sessionExercises)
    .where(inArray(sessionExercises.sessionId, sessionIds))
    .orderBy(asc(sessionExercises.sessionId), asc(sessionExercises.position));

  const setRows =
    exerciseRows.length === 0
      ? []
      : await ex
          .select()
          .from(setLogs)
          .where(
            inArray(
              setLogs.sessionExerciseId,
              ex.select({ id: sessionExercises.id }).from(sessionExercises).where(inArray(sessionExercises.sessionId, sessionIds)),
            ),
          )
          .orderBy(asc(setLogs.sessionExerciseId), asc(setLogs.position));

  const setsByExercise = groupBy(setRows, (s) => s.sessionExerciseId);
  const exercisesBySession = groupBy(exerciseRows, (e) => e.sessionId);

  return rows.map((r) =>
    toSession(
      r,
      (exercisesBySession.get(r.id) ?? []).map((e) => toSessionExercise(e, setsByExercise.get(e.id) ?? [])),
    ),
  );
}

function toSession(r: SessionRow, exercises: SessionExercise[]): WorkoutSession {
  const s: WorkoutSession = {
    id: r.id,
    date: r.date,
    name: r.name,
    type: r.type as WorkoutSession['type'],
    status: r.status as WorkoutSession['status'],
    exercises,
  };
  if (r.programmeId != null && r.versionId != null && r.versionNumber != null && r.dayIndex != null) {
    s.source = {
      programmeId: r.programmeId,
      programmeName: r.programmeName ?? '',
      versionId: r.versionId,
      versionNumber: r.versionNumber,
      dayIndex: r.dayIndex,
    };
  }
  if (r.notes != null) s.notes = r.notes;
  if (r.startedAt) s.startedAt = r.startedAt.toISOString();
  if (r.completedAt) s.completedAt = r.completedAt.toISOString();
  if (r.isSample) s.isSample = true;
  return s;
}

function toSessionExercise(e: ExerciseRow, sets: SetRow[]): SessionExercise {
  const out: SessionExercise = {
    id: e.clientId,
    exerciseId: e.exerciseId,
    sets: sets.map(
      (s): SetLog => ({ id: s.clientId, weightKg: s.weightKg, reps: s.reps, completed: s.completed }),
    ),
  };
  if (e.targetSets != null) {
    out.target = { sets: e.targetSets, repMin: e.targetRepMin ?? 0, repMax: e.targetRepMax ?? 0 };
    if (e.targetWeightKg != null) out.target.weightKg = e.targetWeightKg;
  }
  return out;
}

/* ---------------- Writes ---------------- */

/** Creates or fully replaces a session (including its exercises and set logs). Run inside a transaction. */
export async function writeSession(tx: Tx, userId: string, s: WorkoutSession): Promise<void> {
  const values = {
    date: s.date,
    name: s.name,
    type: s.type,
    status: s.status,
    programmeId: s.source?.programmeId ?? null,
    programmeName: s.source?.programmeName ?? null,
    versionId: s.source?.versionId ?? null,
    versionNumber: s.source?.versionNumber ?? null,
    dayIndex: s.source?.dayIndex ?? null,
    notes: s.notes ?? null,
    startedAt: s.startedAt ? new Date(s.startedAt) : null,
    completedAt: s.completedAt ? new Date(s.completedAt) : null,
    isSample: s.isSample ?? false,
  };
  const written = await tx
    .insert(workoutSessions)
    .values({ id: s.id, userId, ...values })
    .onConflictDoUpdate({
      target: workoutSessions.id,
      set: { ...values, updatedAt: new Date() },
      setWhere: eq(workoutSessions.userId, userId),
    })
    .returning({ id: workoutSessions.id });
  assertOwnedWrite(written.length, 1);

  // Children are replaced wholesale: a session is small and always saved as a unit.
  await tx.delete(sessionExercises).where(eq(sessionExercises.sessionId, s.id));
  if (s.exercises.length === 0) return;

  const inserted = await tx
    .insert(sessionExercises)
    .values(
      s.exercises.map((e, position) => ({
        sessionId: s.id,
        position,
        clientId: e.id,
        exerciseId: e.exerciseId,
        targetSets: e.target?.sets ?? null,
        targetRepMin: e.target?.repMin ?? null,
        targetRepMax: e.target?.repMax ?? null,
        targetWeightKg: e.target?.weightKg ?? null,
      })),
    )
    .returning({ id: sessionExercises.id, position: sessionExercises.position });
  const rowIdByPosition = new Map(inserted.map((r) => [r.position, r.id]));

  const sets = s.exercises.flatMap((e, position) =>
    e.sets.map((set, setPosition) => ({
      sessionExerciseId: rowIdByPosition.get(position)!,
      position: setPosition,
      clientId: set.id,
      weightKg: set.weightKg,
      reps: set.reps,
      completed: set.completed,
    })),
  );
  if (sets.length > 0) await tx.insert(setLogs).values(sets);
}

export function saveSession(ex: Executor, userId: string, s: WorkoutSession): Promise<void> {
  return ex.transaction((tx) => writeSession(tx, userId, s));
}

export async function deleteSession(ex: Executor, userId: string, id: string): Promise<boolean> {
  const deleted = await ex
    .delete(workoutSessions)
    .where(and(eq(workoutSessions.id, id), eq(workoutSessions.userId, userId)))
    .returning({ id: workoutSessions.id });
  return deleted.length > 0;
}
