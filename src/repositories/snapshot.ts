import { eq } from 'drizzle-orm';
import type { Executor } from '../db/client.ts';
import { bodyLogs, customExercises, foodEntries, foods, programmes, userBodyProfiles, userNutritionTargets, userSettings, workoutSessions } from '../db/schema.ts';
import type { AppData } from '../domain/schemas.ts';
import { getBodyProfile, insertBodyLogs, listBodyLogs, saveBodyProfile } from './body.ts';
import { insertExercises, listExercises } from './exercises.ts';
import { getNutritionTargets, insertFoodEntries, insertFoods, listFoodEntries, listFoods, saveNutritionTargets } from './nutrition.ts';
import { insertProgrammes, listProgrammes, listVersions, writeVersion } from './programmes.ts';
import { listSessions, writeSession } from './sessions.ts';
import { getState, saveState } from './state.ts';
import { getDefaultSettings } from './users.ts';

/** Everything one user's app needs, in the same shape the frontend keeps in memory. */
export async function loadSnapshot(ex: Executor, userId: string): Promise<AppData> {
  return ex.transaction(
    async (tx) => {
      // One connection per transaction, so these run one after another.
      const state = (await getState(tx, userId)) ?? { activeVersionId: null, settings: await getDefaultSettings(tx) };
      return {
        schemaVersion: 2 as const,
        programmes: await listProgrammes(tx, userId),
        programmeVersions: await listVersions(tx, userId),
        activeVersionId: state.activeVersionId,
        sessions: await listSessions(tx, userId),
        customExercises: await listExercises(tx, userId),
        settings: state.settings,
        bodyProfile: await getBodyProfile(tx, userId),
        bodyLogs: await listBodyLogs(tx, userId),
        foods: await listFoods(tx, userId),
        foodEntries: await listFoodEntries(tx, userId),
        nutritionTargets: await getNutritionTargets(tx, userId),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

/** Atomically replaces ALL of this user's data with `data` (import, reset to sample data, catching up after offline use). */
export async function replaceSnapshot(ex: Executor, userId: string, data: AppData): Promise<void> {
  await ex.transaction(async (tx) => {
    await deleteUserData(tx, userId);
    await insertProgrammes(tx, userId, data.programmes);
    for (const v of data.programmeVersions) await writeVersion(tx, userId, v);
    await insertExercises(tx, userId, data.customExercises);
    for (const s of data.sessions) await writeSession(tx, userId, s);
    await saveState(tx, userId, { activeVersionId: data.activeVersionId, settings: data.settings });
    if (data.bodyProfile) await saveBodyProfile(tx, userId, data.bodyProfile);
    await insertBodyLogs(tx, userId, data.bodyLogs ?? []);
    await insertFoods(tx, userId, data.foods ?? []);
    await insertFoodEntries(tx, userId, data.foodEntries ?? []);
    if (data.nutritionTargets) await saveNutritionTargets(tx, userId, data.nutritionTargets);
  });
}

/** Removes all of this user's training, body and nutrition data (the account itself stays). */
export function clearSnapshot(ex: Executor, userId: string): Promise<void> {
  return ex.transaction((tx) => deleteUserData(tx, userId));
}

async function deleteUserData(ex: Executor, userId: string): Promise<void> {
  // Child tables go via ON DELETE CASCADE; versions go with their programme.
  await ex.delete(workoutSessions).where(eq(workoutSessions.userId, userId));
  await ex.delete(programmes).where(eq(programmes.userId, userId));
  await ex.delete(customExercises).where(eq(customExercises.userId, userId));
  await ex.delete(bodyLogs).where(eq(bodyLogs.userId, userId));
  await ex.delete(userSettings).where(eq(userSettings.userId, userId));
  await ex.delete(userBodyProfiles).where(eq(userBodyProfiles.userId, userId));
  await ex.delete(foodEntries).where(eq(foodEntries.userId, userId));
  await ex.delete(foods).where(eq(foods.userId, userId));
  await ex.delete(userNutritionTargets).where(eq(userNutritionTargets.userId, userId));
}
