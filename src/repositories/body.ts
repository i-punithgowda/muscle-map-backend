import { and, asc, eq } from 'drizzle-orm';
import type { Executor } from '../db/client.ts';
import { bodyLogs, userBodyProfiles } from '../db/schema.ts';
import type { BodyLog, BodyProfile } from '../domain/schemas.ts';
import { assertOwnedWrite, chunks, excluded } from './util.ts';

/* ---------------- Profile ---------------- */

export async function getBodyProfile(ex: Executor, userId: string): Promise<BodyProfile> {
  const [row] = await ex.select().from(userBodyProfiles).where(eq(userBodyProfiles.userId, userId));
  if (!row) return {};
  const p: BodyProfile = {};
  if (row.sex) p.sex = row.sex as BodyProfile['sex'];
  if (row.birthYear != null) p.birthYear = row.birthYear;
  if (row.heightCm != null) p.heightCm = row.heightCm;
  if (row.activityLevel) p.activityLevel = row.activityLevel as BodyProfile['activityLevel'];
  if (row.bmiScale) p.bmiScale = row.bmiScale as BodyProfile['bmiScale'];
  return p;
}

export async function saveBodyProfile(ex: Executor, userId: string, p: BodyProfile): Promise<void> {
  const values = {
    sex: p.sex ?? null,
    birthYear: p.birthYear ?? null,
    heightCm: p.heightCm ?? null,
    activityLevel: p.activityLevel ?? null,
    bmiScale: p.bmiScale ?? null,
  };
  await ex
    .insert(userBodyProfiles)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: userBodyProfiles.userId, set: { ...values, updatedAt: new Date() } });
}

/* ---------------- Log ---------------- */

export async function listBodyLogs(ex: Executor, userId: string): Promise<BodyLog[]> {
  const rows = await ex.select().from(bodyLogs).where(eq(bodyLogs.userId, userId)).orderBy(asc(bodyLogs.date), asc(bodyLogs.createdAt));
  return rows.map((r) => {
    const log: BodyLog = { id: r.id, date: r.date, measurements: r.measurements ?? {} };
    if (r.weightKg != null) log.weightKg = r.weightKg;
    if (r.bodyFatPct != null) log.bodyFatPct = r.bodyFatPct;
    if (r.notes) log.notes = r.notes;
    return log;
  });
}

export async function insertBodyLogs(ex: Executor, userId: string, list: BodyLog[]): Promise<void> {
  for (const chunk of chunks(list, 500)) {
    const written = await ex
      .insert(bodyLogs)
      .values(
        chunk.map((l) => ({
          id: l.id,
          date: l.date,
          weightKg: l.weightKg ?? null,
          bodyFatPct: l.bodyFatPct ?? null,
          measurements: l.measurements,
          notes: l.notes ?? null,
          userId,
        })),
      )
      .onConflictDoUpdate({
        target: bodyLogs.id,
        set: {
          date: excluded('date'),
          weightKg: excluded('weight_kg'),
          bodyFatPct: excluded('body_fat_pct'),
          measurements: excluded('measurements'),
          notes: excluded('notes'),
          updatedAt: new Date(),
        },
        setWhere: eq(bodyLogs.userId, userId),
      })
      .returning({ id: bodyLogs.id });
    assertOwnedWrite(written.length, chunk.length);
  }
}

export function saveBodyLog(ex: Executor, userId: string, log: BodyLog): Promise<void> {
  return insertBodyLogs(ex, userId, [log]);
}

export async function deleteBodyLog(ex: Executor, userId: string, id: string): Promise<void> {
  await ex.delete(bodyLogs).where(and(eq(bodyLogs.id, id), eq(bodyLogs.userId, userId)));
}
