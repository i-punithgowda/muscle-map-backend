import type { ProgrammeSeed } from '../scripts/seedFormat.ts';

/**
 * My current Push / Pull / Legs plan.
 *
 * Exercise ids come from the built-in library (frontend/src/domain/exerciseLibrary.ts)
 * or from `customExercises` below. Each line is
 *   [exerciseId, sets, repMin, repMax]            e.g. ['leg-press', 3, 10, 12]
 *   [exerciseId, sets, repMin, repMax, startKg]   optional starting weight
 *
 * Load it with:  npm run db:seed   (or: npm run db:seed -- src/seeds/<file>.ts)
 * Edit and re-run with --force to overwrite V1, or change the plan in the app
 * (Programme → Create V2) to keep V1 in history.
 */
const seed: ProgrammeSeed = {
  programmeId: 'my-ppl',
  versionId: 'my-ppl-v1',
  name: 'My PPL',
  split: 'ppl',
  notes: 'Push (chest) · Pull · Legs · Push (shoulders) · Legs',

  week: {
    Mon: {
      name: 'Push 1 · Chest',
      type: 'Push',
      exercises: [
        ['dumbbell-bench-press', 3, 8, 12],
        ['incline-dumbbell-press', 3, 8, 12],
        ['machine-shoulder-press', 3, 8, 12],
        ['lateral-raise', 3, 12, 15],
        ['straight-bar-pushdown', 3, 10, 12], // straight bar, not rope
        ['cable-bar-overhead-extension', 3, 10, 12], // bar, not rope
      ],
    },
    Tue: {
      name: 'Pull',
      type: 'Pull',
      exercises: [
        ['lat-pulldown', 3, 8, 12],
        ['seated-cable-row', 3, 8, 12],
        ['t-bar-row', 3, 8, 12],
        ['face-pull', 3, 12, 15],
        ['barbell-curl', 3, 8, 12],
        ['incline-dumbbell-curl', 3, 10, 12],
      ],
    },
    Wed: {
      name: 'Legs 1',
      type: 'Legs',
      exercises: [
        ['machine-squat', 3, 8, 12],
        ['leg-extension', 3, 10, 15],
        ['seated-hamstring-curl', 3, 10, 15], // on the combined leg extension / curl machine
        ['calf-raise', 3, 12, 15],
      ],
    },
    Thu: {
      name: 'Push 2 · Shoulders',
      type: 'Push',
      exercises: [
        ['shoulder-press', 3, 8, 12],
        ['cable-lateral-raise', 3, 12, 15],
        ['machine-incline-chest-press', 3, 8, 12],
        ['pec-deck', 3, 10, 15],
        ['v-bar-pushdown', 3, 10, 12],
        ['dumbbell-overhead-triceps-extension', 3, 10, 12],
      ],
    },
    Fri: {
      name: 'Legs 2',
      type: 'Legs',
      exercises: [
        ['leg-press', 3, 10, 12],
        ['bulgarian-split-squat', 3, 8, 12],
        ['leg-extension', 3, 10, 15],
        ['romanian-deadlift', 3, 8, 10],
        ['calf-raise', 3, 12, 15],
      ],
    },
    Sat: 'rest',
    Sun: 'rest',
  },

  // Exercises that aren't in the built-in library. Muscle ids: see frontend/src/domain/muscles.ts.
  customExercises: [],
};

export default seed;
