import { and, asc, eq } from 'drizzle-orm';
import type { Executor } from '../db/client.ts';
import { customExercises } from '../db/schema.ts';
import type { Exercise } from '../domain/schemas.ts';
import { assertOwnedWrite, chunks, excluded } from './util.ts';

/** Only user-created exercises are stored; the built-in library ships with the frontend. */
export async function listExercises(ex: Executor, userId: string): Promise<Exercise[]> {
  const rows = await ex.select().from(customExercises).where(eq(customExercises.userId, userId)).orderBy(asc(customExercises.createdAt));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    equipment: r.equipment as Exercise['equipment'],
    primary: r.primaryMuscles,
    secondary: r.secondaryMuscles,
    builtIn: false,
  }));
}

export async function insertExercises(ex: Executor, userId: string, list: Exercise[]): Promise<void> {
  for (const chunk of chunks(list, 500)) {
    const written = await ex
      .insert(customExercises)
      .values(
        chunk.map((e) => ({
          id: e.id,
          name: e.name,
          equipment: e.equipment,
          primaryMuscles: e.primary,
          secondaryMuscles: e.secondary,
          userId,
        })),
      )
      .onConflictDoUpdate({
        target: customExercises.id,
        set: {
          name: excluded('name'),
          equipment: excluded('equipment'),
          primaryMuscles: excluded('primary_muscles'),
          secondaryMuscles: excluded('secondary_muscles'),
          updatedAt: new Date(),
        },
        setWhere: eq(customExercises.userId, userId),
      })
      .returning({ id: customExercises.id });
    assertOwnedWrite(written.length, chunk.length);
  }
}

export function saveExercise(ex: Executor, userId: string, e: Exercise): Promise<void> {
  return insertExercises(ex, userId, [e]);
}

export async function deleteExercise(ex: Executor, userId: string, id: string): Promise<boolean> {
  const deleted = await ex
    .delete(customExercises)
    .where(and(eq(customExercises.id, id), eq(customExercises.userId, userId)))
    .returning({ id: customExercises.id });
  return deleted.length > 0;
}
