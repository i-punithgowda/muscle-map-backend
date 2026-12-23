import { and, asc, eq, inArray, type SQL } from 'drizzle-orm';
import type { Executor, Tx } from '../db/client.ts';
import { plannedExercises, programmeDays, programmes, programmeVersions } from '../db/schema.ts';
import type { PlannedExercise, Programme, ProgrammeDay, ProgrammeVersion } from '../domain/schemas.ts';
import { HttpError } from '../http/errors.ts';
import { assertOwnedWrite, chunks, excluded, groupBy } from './util.ts';

type ProgrammeRow = typeof programmes.$inferSelect;
type VersionRow = typeof programmeVersions.$inferSelect;

/* ---------------- Programmes ---------------- */

export async function listProgrammes(ex: Executor, userId: string): Promise<Programme[]> {
  const rows = await ex.select().from(programmes).where(eq(programmes.userId, userId)).orderBy(asc(programmes.createdAt));
  return rows.map(toProgramme);
}

export async function getProgramme(ex: Executor, userId: string, id: string): Promise<Programme | null> {
  const [row] = await ex.select().from(programmes).where(and(eq(programmes.id, id), eq(programmes.userId, userId)));
  return row ? toProgramme(row) : null;
}

function toProgramme(r: ProgrammeRow): Programme {
  const p: Programme = { id: r.id, name: r.name, createdAt: r.createdAt.toISOString() };
  if (r.split != null) p.split = r.split;
  if (r.isSample) p.isSample = true;
  return p;
}

export async function saveProgramme(ex: Executor, userId: string, p: Programme): Promise<void> {
  await insertProgrammes(ex, userId, [p]);
}

export async function insertProgrammes(ex: Executor, userId: string, list: Programme[]): Promise<void> {
  if (list.length === 0) return;
  for (const chunk of chunks(list, 500)) {
    const written = await ex
      .insert(programmes)
      .values(
        chunk.map((p) => ({
          id: p.id,
          name: p.name,
          split: p.split ?? null,
          isSample: p.isSample ?? false,
          createdAt: new Date(p.createdAt),
          userId,
        })),
      )
      .onConflictDoUpdate({
        target: programmes.id,
        set: {
          name: excluded('name'),
          split: excluded('split'),
          isSample: excluded('is_sample'),
          updatedAt: new Date(),
        },
        setWhere: eq(programmes.userId, userId),
      })
      .returning({ id: programmes.id });
    assertOwnedWrite(written.length, chunk.length);
  }
}

/** Deleting a programme cascades to its versions. Sessions keep their own copy of the programme name. */
export async function deleteProgramme(ex: Executor, userId: string, id: string): Promise<boolean> {
  const deleted = await ex
    .delete(programmes)
    .where(and(eq(programmes.id, id), eq(programmes.userId, userId)))
    .returning({ id: programmes.id });
  return deleted.length > 0;
}

/* ---------------- Versions ---------------- */

export async function listVersions(
  ex: Executor,
  userId: string,
  filter: { programmeId?: string; id?: string } = {},
): Promise<ProgrammeVersion[]> {
  const conds: SQL[] = [eq(programmeVersions.userId, userId)];
  if (filter.id) conds.push(eq(programmeVersions.id, filter.id));
  if (filter.programmeId) conds.push(eq(programmeVersions.programmeId, filter.programmeId));
  const scope = and(...conds)!;
  const rows = await ex
    .select()
    .from(programmeVersions)
    .where(scope)
    .orderBy(asc(programmeVersions.programmeId), asc(programmeVersions.number));
  return hydrateVersions(ex, rows, scope);
}

export async function getVersion(ex: Executor, userId: string, id: string): Promise<ProgrammeVersion | null> {
  const [v] = await listVersions(ex, userId, { id });
  return v ?? null;
}

/** Loads the days and planned exercises of the versions matching `scope` (subqueries, so no huge IN lists). */
async function hydrateVersions(ex: Executor, rows: VersionRow[], scope: SQL): Promise<ProgrammeVersion[]> {
  if (rows.length === 0) return [];
  const versionIds = ex.select({ id: programmeVersions.id }).from(programmeVersions).where(scope);
  const dayRows = await ex
    .select()
    .from(programmeDays)
    .where(inArray(programmeDays.versionId, versionIds))
    .orderBy(asc(programmeDays.versionId), asc(programmeDays.dayIndex));
  const plannedRows =
    dayRows.length === 0
      ? []
      : await ex
          .select()
          .from(plannedExercises)
          .where(
            inArray(
              plannedExercises.dayId,
              ex.select({ id: programmeDays.id }).from(programmeDays).where(inArray(programmeDays.versionId, versionIds)),
            ),
          )
          .orderBy(asc(plannedExercises.dayId), asc(plannedExercises.position));

  const plannedByDay = groupBy(plannedRows, (p) => p.dayId);
  const daysByVersion = groupBy(dayRows, (d) => d.versionId);

  return rows.map((r) => {
    const days = (daysByVersion.get(r.id) ?? []).map(
      (d): ProgrammeDay => ({
        rest: d.rest,
        name: d.name,
        type: d.type as ProgrammeDay['type'],
        exercises: (plannedByDay.get(d.id) ?? []).map((p) => {
          const planned: PlannedExercise = {
            id: p.clientId,
            exerciseId: p.exerciseId,
            targetSets: p.targetSets,
            repMin: p.repMin,
            repMax: p.repMax,
          };
          if (p.targetWeightKg != null) planned.targetWeightKg = p.targetWeightKg;
          return planned;
        }),
      }),
    );
    const v: ProgrammeVersion = {
      id: r.id,
      programmeId: r.programmeId,
      number: r.number,
      createdAt: r.createdAt.toISOString(),
      days,
    };
    if (r.notes != null) v.notes = r.notes;
    return v;
  });
}

/** Creates or fully replaces a version and its 7 days. Run inside a transaction. */
export async function writeVersion(tx: Tx, userId: string, v: ProgrammeVersion): Promise<void> {
  const [parent] = await tx
    .select({ id: programmes.id })
    .from(programmes)
    .where(and(eq(programmes.id, v.programmeId), eq(programmes.userId, userId)));
  if (!parent) throw new HttpError(400, `Programme ${v.programmeId} not found`);

  const written = await tx
    .insert(programmeVersions)
    .values({
      id: v.id,
      programmeId: v.programmeId,
      number: v.number,
      notes: v.notes ?? null,
      createdAt: new Date(v.createdAt),
      userId,
    })
    .onConflictDoUpdate({
      target: programmeVersions.id,
      set: { programmeId: v.programmeId, number: v.number, notes: v.notes ?? null, updatedAt: new Date() },
      setWhere: eq(programmeVersions.userId, userId),
    })
    .returning({ id: programmeVersions.id });
  assertOwnedWrite(written.length, 1);

  await tx.delete(programmeDays).where(eq(programmeDays.versionId, v.id));
  const dayRows = await tx
    .insert(programmeDays)
    .values(v.days.map((d, dayIndex) => ({ versionId: v.id, dayIndex, rest: d.rest, name: d.name, type: d.type })))
    .returning({ id: programmeDays.id, dayIndex: programmeDays.dayIndex });
  const dayIdByIndex = new Map(dayRows.map((d) => [d.dayIndex, d.id]));

  const planned = v.days.flatMap((d, dayIndex) =>
    d.exercises.map((p, position) => ({
      dayId: dayIdByIndex.get(dayIndex)!,
      position,
      clientId: p.id,
      exerciseId: p.exerciseId,
      targetSets: p.targetSets,
      repMin: p.repMin,
      repMax: p.repMax,
      targetWeightKg: p.targetWeightKg ?? null,
    })),
  );
  if (planned.length > 0) await tx.insert(plannedExercises).values(planned);
}

export function saveVersion(ex: Executor, userId: string, v: ProgrammeVersion): Promise<void> {
  return ex.transaction((tx) => writeVersion(tx, userId, v));
}

/** If this was the active version, user_settings.active_version_id is cleared by the FK (ON DELETE SET NULL). */
export async function deleteVersion(ex: Executor, userId: string, id: string): Promise<boolean> {
  const deleted = await ex
    .delete(programmeVersions)
    .where(and(eq(programmeVersions.id, id), eq(programmeVersions.userId, userId)))
    .returning({ id: programmeVersions.id });
  return deleted.length > 0;
}
