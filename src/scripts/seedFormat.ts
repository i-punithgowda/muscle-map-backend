import type { Exercise, ProgrammeVersion } from '../domain/schemas.ts';

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** [exerciseId, sets, repMin, repMax, startKg?] */
export type SeedExercise = [exerciseId: string, sets: number, repMin: number, repMax: number, startKg?: number];

export interface SeedDay {
  name: string;
  type: ProgrammeVersion['days'][number]['type'];
  exercises: SeedExercise[];
}

/** A compact, hand-editable programme definition for `npm run db:seed`. */
export interface ProgrammeSeed {
  /** Stable ids, so re-running the seed updates the same programme instead of duplicating it. */
  programmeId: string;
  versionId: string;
  name: string;
  /** Split template id shown in the app (ppl, ppl-ul, upper-lower, bro, arnold, full-body, custom). */
  split?: string;
  notes?: string;
  week: Record<Weekday, SeedDay | 'rest'>;
  customExercises?: Omit<Exercise, 'builtIn'>[];
}
