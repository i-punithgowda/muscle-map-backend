import { and, eq } from 'drizzle-orm';
import type { Executor } from '../db/client.ts';
import { programmeVersions, userSettings } from '../db/schema.ts';
import { DEFAULT_SETTINGS, settingsSchema, type AppState } from '../domain/schemas.ts';
import { HttpError } from '../http/errors.ts';

/** Null if the user has no settings row yet. */
export async function getState(ex: Executor, userId: string): Promise<AppState | null> {
  const [row] = await ex.select().from(userSettings).where(eq(userSettings.userId, userId));
  if (!row) return null;
  // Tolerate settings written by older app versions: fill in any missing keys.
  const settings = settingsSchema.safeParse({ ...DEFAULT_SETTINGS, ...row.settings });
  return { activeVersionId: row.activeVersionId, settings: settings.success ? settings.data : DEFAULT_SETTINGS };
}

export async function saveState(ex: Executor, userId: string, state: AppState): Promise<void> {
  if (state.activeVersionId) {
    const [own] = await ex
      .select({ id: programmeVersions.id })
      .from(programmeVersions)
      .where(and(eq(programmeVersions.id, state.activeVersionId), eq(programmeVersions.userId, userId)));
    if (!own) throw new HttpError(400, 'activeVersionId does not match any of your programme versions');
  }
  await ex
    .insert(userSettings)
    .values({ userId, activeVersionId: state.activeVersionId, settings: state.settings })
    .onConflictDoUpdate({
      target: userSettings.userId,
      set: { activeVersionId: state.activeVersionId, settings: state.settings, updatedAt: new Date() },
    });
}
