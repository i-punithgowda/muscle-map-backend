import { z } from 'zod';

/**
 * API contract. These schemas mirror the frontend's domain types
 * (frontend/src/domain/types.ts) and are the single source of truth for what the
 * backend accepts. The TypeScript types below are inferred from them.
 */

export const WORKOUT_TYPES = ['Push', 'Pull', 'Legs', 'Upper', 'Lower', 'Custom'] as const;
export const EQUIPMENT = ['Barbell', 'Dumbbell', 'Cable', 'Machine', 'Bodyweight', 'Other'] as const;
export const SESSION_STATUSES = ['in_progress', 'completed'] as const;

const id = z.string().trim().min(1).max(100);
const isoDateTime = z.iso.datetime({ offset: true });
const shortText = z.string().max(200);
const longText = z.string().max(5000);
const count = (max: number) => z.number().int().min(0).max(max);
const kg = z.number().finite().min(0).max(2000);

/* ---------------- Exercises ---------------- */

export const exerciseSchema = z.object({
  id,
  name: z.string().trim().min(1).max(200),
  equipment: z.enum(EQUIPMENT),
  primary: z.array(z.string().min(1).max(50)).max(30),
  secondary: z.array(z.string().min(1).max(50)).max(30),
  /** Ignored on write: everything stored in the database is a custom exercise. */
  builtIn: z.boolean().optional(),
});

/* ---------------- Programmes ---------------- */

export const programmeSchema = z.object({
  id,
  name: z.string().trim().min(1).max(200),
  split: z.string().max(50).optional(),
  createdAt: isoDateTime,
  isSample: z.boolean().optional(),
});

export const plannedExerciseSchema = z.object({
  id,
  exerciseId: id,
  targetSets: count(100),
  repMin: count(1000),
  repMax: count(1000),
  targetWeightKg: kg.optional(),
});

export const programmeDaySchema = z.object({
  rest: z.boolean(),
  name: shortText,
  type: z.enum(WORKOUT_TYPES),
  exercises: z.array(plannedExerciseSchema).max(100),
});

export const programmeVersionSchema = z.object({
  id,
  programmeId: id,
  number: z.number().int().min(1).max(100_000),
  createdAt: isoDateTime,
  notes: longText.optional(),
  /** Index 0 = Monday … 6 = Sunday. */
  days: z.array(programmeDaySchema).length(7),
});

/* ---------------- Sessions & set logs ---------------- */

export const setLogSchema = z.object({
  id,
  weightKg: kg.nullable(),
  reps: count(1000).nullable(),
  completed: z.boolean(),
});

export const setTargetSchema = z.object({
  sets: count(100),
  repMin: count(1000),
  repMax: count(1000),
  weightKg: kg.optional(),
});

export const sessionExerciseSchema = z.object({
  id,
  exerciseId: id,
  target: setTargetSchema.optional(),
  sets: z.array(setLogSchema).max(100),
});

export const sessionSourceSchema = z.object({
  programmeId: id,
  programmeName: shortText,
  versionId: id,
  versionNumber: z.number().int().min(1),
  dayIndex: z.number().int().min(0).max(6),
});

export const sessionSchema = z.object({
  id,
  date: z.iso.date(),
  name: shortText,
  type: z.enum(WORKOUT_TYPES),
  status: z.enum(SESSION_STATUSES),
  source: sessionSourceSchema.optional(),
  exercises: z.array(sessionExerciseSchema).max(100),
  notes: longText.optional(),
  startedAt: isoDateTime.optional(),
  completedAt: isoDateTime.optional(),
  isSample: z.boolean().optional(),
});

/* ---------------- Body & progress ---------------- */

export const SEXES = ['male', 'female'] as const;
export const ACTIVITY_LEVELS = ['sedentary', 'light', 'moderate', 'active', 'very_active'] as const;
export const BMI_SCALES = ['who', 'asian'] as const;
export const MEASUREMENT_SITES = [
  'neck',
  'shoulders',
  'chest',
  'waist',
  'hips',
  'armLeft',
  'armRight',
  'thighLeft',
  'thighRight',
  'calfLeft',
  'calfRight',
] as const;

export const bodyProfileSchema = z.object({
  sex: z.enum(SEXES).optional(),
  birthYear: z.number().int().min(1900).max(2100).optional(),
  heightCm: z.number().finite().min(50).max(272).optional(),
  activityLevel: z.enum(ACTIVITY_LEVELS).optional(),
  bmiScale: z.enum(BMI_SCALES).optional(),
});

export const measurementsSchema = z.partialRecord(z.enum(MEASUREMENT_SITES), z.number().finite().min(1).max(300));

export const bodyLogSchema = z.object({
  id,
  date: z.iso.date(),
  weightKg: z.number().finite().min(10).max(500).optional(),
  bodyFatPct: z.number().finite().min(1).max(80).optional(),
  measurements: measurementsSchema,
  notes: longText.optional(),
});

/* ---------------- Nutrition ---------------- */

export const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks'] as const;
export const FOOD_SOURCES = ['custom', 'off'] as const;

/** Nutrition per 100 g (or 100 ml). Grams of a macro can't exceed 100. */
export const nutrientsSchema = z.object({
  kcal: z.number().finite().min(0).max(950),
  protein: z.number().finite().min(0).max(100),
  carbs: z.number().finite().min(0).max(100),
  fat: z.number().finite().min(0).max(100),
  fiber: z.number().finite().min(0).max(100).optional(),
});

const foodName = z.string().trim().min(1).max(200);
const barcode = z.string().regex(/^\d{4,20}$/, 'Barcode must be 4–20 digits');
const servingG = z.number().finite().min(0.1).max(5000);

/** A food the user saved (typed in themselves, or kept from the online database). */
export const foodSchema = z.object({
  id,
  name: foodName,
  brand: shortText.optional(),
  per100g: nutrientsSchema,
  servingG: servingG.optional(),
  servingLabel: shortText.optional(),
  source: z.enum(FOOD_SOURCES),
  barcode: barcode.optional(),
});

/** One logged food. Keeps its own copy of the nutrition values, so editing or deleting a food never rewrites history. */
export const foodEntrySchema = z.object({
  id,
  date: z.iso.date(),
  meal: z.enum(MEALS),
  name: foodName,
  brand: shortText.optional(),
  per100g: nutrientsSchema,
  grams: z.number().finite().min(0.1).max(10000),
  servingG: servingG.optional(),
  servingLabel: shortText.optional(),
  source: z.enum(FOOD_SOURCES),
  foodId: id.optional(),
  barcode: barcode.optional(),
});

/** Daily goals (any can be unset), plus the Macro Calculator inputs that produced them. */
export const nutritionTargetsSchema = z.object({
  calories: z.number().int().min(500).max(10000).optional(),
  proteinG: z.number().int().min(0).max(1000).optional(),
  carbsG: z.number().int().min(0).max(2000).optional(),
  fatG: z.number().int().min(0).max(1000).optional(),
  proteinPerKg: z.number().finite().min(0.5).max(4).optional(),
  fatPct: z.number().finite().min(10).max(60).optional(),
});

/* ---------------- Settings & whole snapshot ---------------- */

export const settingsSchema = z.object({
  targetEffectiveSets: z.number().finite().min(0).max(100),
  secondaryFactor: z.number().finite().min(0).max(1),
  requireDirectForAdequate: z.boolean(),
  muscleTargets: z.record(z.string().max(50), z.number().finite().min(0).max(100)),
});

export const DEFAULT_SETTINGS: TrainingSettings = {
  targetEffectiveSets: 6,
  secondaryFactor: 0.5,
  requireDirectForAdequate: true,
  muscleTargets: {},
};

export const stateSchema = z.object({
  activeVersionId: id.nullable(),
  settings: settingsSchema,
});

export const appDataSchema = z
  .object({
    schemaVersion: z.literal(2),
    programmes: z.array(programmeSchema),
    programmeVersions: z.array(programmeVersionSchema),
    activeVersionId: id.nullable(),
    sessions: z.array(sessionSchema),
    customExercises: z.array(exerciseSchema),
    settings: settingsSchema,
    // Optional so clients from before Body & Progress can still sync.
    bodyProfile: bodyProfileSchema.optional(),
    bodyLogs: z.array(bodyLogSchema).optional(),
    // Optional so clients from before Nutrition can still sync.
    foods: z.array(foodSchema).optional(),
    foodEntries: z.array(foodEntrySchema).optional(),
    nutritionTargets: nutritionTargetsSchema.optional(),
  })
  .superRefine((d, ctx) => {
    const unique = (label: string, ids: string[]) => {
      if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', message: `Duplicate ${label} ids` });
    };
    unique('programme', d.programmes.map((p) => p.id));
    unique('programme version', d.programmeVersions.map((v) => v.id));
    unique('session', d.sessions.map((s) => s.id));
    unique('exercise', d.customExercises.map((e) => e.id));
    unique('body log', (d.bodyLogs ?? []).map((l) => l.id));
    unique('food', (d.foods ?? []).map((f) => f.id));
    unique('food log entry', (d.foodEntries ?? []).map((e) => e.id));

    const programmeIds = new Set(d.programmes.map((p) => p.id));
    for (const v of d.programmeVersions) {
      if (!programmeIds.has(v.programmeId))
        ctx.addIssue({ code: 'custom', message: `Version ${v.id} references missing programme ${v.programmeId}` });
    }
    if (d.activeVersionId && !d.programmeVersions.some((v) => v.id === d.activeVersionId))
      ctx.addIssue({ code: 'custom', message: 'activeVersionId does not match any programme version' });
  });

export type Exercise = z.infer<typeof exerciseSchema>;
export type Programme = z.infer<typeof programmeSchema>;
export type PlannedExercise = z.infer<typeof plannedExerciseSchema>;
export type ProgrammeDay = z.infer<typeof programmeDaySchema>;
export type ProgrammeVersion = z.infer<typeof programmeVersionSchema>;
export type SetLog = z.infer<typeof setLogSchema>;
export type SessionExercise = z.infer<typeof sessionExerciseSchema>;
export type WorkoutSession = z.infer<typeof sessionSchema>;
export type TrainingSettings = z.infer<typeof settingsSchema>;
export type AppState = z.infer<typeof stateSchema>;
export type AppData = z.infer<typeof appDataSchema>;
export type BodyProfile = z.infer<typeof bodyProfileSchema>;
export type BodyLog = z.infer<typeof bodyLogSchema>;
export type Measurements = z.infer<typeof measurementsSchema>;
export type Nutrients = z.infer<typeof nutrientsSchema>;
export type Food = z.infer<typeof foodSchema>;
export type FoodEntry = z.infer<typeof foodEntrySchema>;
export type NutritionTargets = z.infer<typeof nutritionTargetsSchema>;
