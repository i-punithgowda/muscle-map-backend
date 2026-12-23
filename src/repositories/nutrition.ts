import { and, asc, eq, gte, lte } from 'drizzle-orm';
import type { Executor } from '../db/client.ts';
import { foodEntries, foods, userNutritionTargets } from '../db/schema.ts';
import type { Food, FoodEntry, Nutrients, NutritionTargets } from '../domain/schemas.ts';
import { assertOwnedWrite, chunks, excluded } from './util.ts';

type Source = Food['source'];

function nutrientsOf(r: { kcal: number; protein: number; carbs: number; fat: number; fiber: number | null }): Nutrients {
  const n: Nutrients = { kcal: r.kcal, protein: r.protein, carbs: r.carbs, fat: r.fat };
  if (r.fiber != null) n.fiber = r.fiber;
  return n;
}

const nutrientColumns = (n: Nutrients) => ({ kcal: n.kcal, protein: n.protein, carbs: n.carbs, fat: n.fat, fiber: n.fiber ?? null });

/** Shared optional fields: only set keys that have values, so the API echoes what the app sent. */
function extras<T extends object>(target: T, r: { brand: string | null; servingG: number | null; servingLabel: string | null; barcode: string | null }): T {
  const t = target as T & Partial<Pick<Food, 'brand' | 'servingG' | 'servingLabel' | 'barcode'>>;
  if (r.brand) t.brand = r.brand;
  if (r.servingG != null) t.servingG = r.servingG;
  if (r.servingLabel) t.servingLabel = r.servingLabel;
  if (r.barcode) t.barcode = r.barcode;
  return t;
}

const updateNutrients = {
  kcal: excluded('kcal'),
  protein: excluded('protein'),
  carbs: excluded('carbs'),
  fat: excluded('fat'),
  fiber: excluded('fiber'),
};

/* ---------------- Saved foods ---------------- */

export async function listFoods(ex: Executor, userId: string): Promise<Food[]> {
  const rows = await ex.select().from(foods).where(eq(foods.userId, userId)).orderBy(asc(foods.name));
  return rows.map((r) => extras<Food>({ id: r.id, name: r.name, per100g: nutrientsOf(r), source: r.source as Source }, r));
}

export async function insertFoods(ex: Executor, userId: string, list: Food[]): Promise<void> {
  for (const chunk of chunks(list, 500)) {
    const written = await ex
      .insert(foods)
      .values(
        chunk.map((f) => ({
          id: f.id,
          name: f.name,
          brand: f.brand ?? null,
          ...nutrientColumns(f.per100g),
          servingG: f.servingG ?? null,
          servingLabel: f.servingLabel ?? null,
          source: f.source,
          barcode: f.barcode ?? null,
          userId,
        })),
      )
      .onConflictDoUpdate({
        target: foods.id,
        set: {
          name: excluded('name'),
          brand: excluded('brand'),
          ...updateNutrients,
          servingG: excluded('serving_g'),
          servingLabel: excluded('serving_label'),
          source: excluded('source'),
          barcode: excluded('barcode'),
          updatedAt: new Date(),
        },
        setWhere: eq(foods.userId, userId),
      })
      .returning({ id: foods.id });
    assertOwnedWrite(written.length, chunk.length);
  }
}

export const saveFood = (ex: Executor, userId: string, food: Food) => insertFoods(ex, userId, [food]);

export async function deleteFood(ex: Executor, userId: string, id: string): Promise<void> {
  await ex.delete(foods).where(and(eq(foods.id, id), eq(foods.userId, userId)));
}

/* ---------------- Food log ---------------- */

export async function listFoodEntries(ex: Executor, userId: string, range: { from?: string; to?: string } = {}): Promise<FoodEntry[]> {
  const rows = await ex
    .select()
    .from(foodEntries)
    .where(
      and(
        eq(foodEntries.userId, userId),
        range.from ? gte(foodEntries.date, range.from) : undefined,
        range.to ? lte(foodEntries.date, range.to) : undefined,
      ),
    )
    .orderBy(asc(foodEntries.date), asc(foodEntries.createdAt));
  return rows.map((r) => {
      const e = extras<FoodEntry>(
        { id: r.id, date: r.date, meal: r.meal as FoodEntry['meal'], name: r.name, per100g: nutrientsOf(r), grams: r.grams, source: r.source as Source },
        r,
      );
      if (r.foodId) e.foodId = r.foodId;
      return e;
    });
}

export async function insertFoodEntries(ex: Executor, userId: string, list: FoodEntry[]): Promise<void> {
  for (const chunk of chunks(list, 500)) {
    const written = await ex
      .insert(foodEntries)
      .values(
        chunk.map((e) => ({
          id: e.id,
          date: e.date,
          meal: e.meal,
          name: e.name,
          brand: e.brand ?? null,
          ...nutrientColumns(e.per100g),
          grams: e.grams,
          servingG: e.servingG ?? null,
          servingLabel: e.servingLabel ?? null,
          source: e.source,
          foodId: e.foodId ?? null,
          barcode: e.barcode ?? null,
          userId,
        })),
      )
      .onConflictDoUpdate({
        target: foodEntries.id,
        set: {
          date: excluded('date'),
          meal: excluded('meal'),
          name: excluded('name'),
          brand: excluded('brand'),
          ...updateNutrients,
          grams: excluded('grams'),
          servingG: excluded('serving_g'),
          servingLabel: excluded('serving_label'),
          source: excluded('source'),
          foodId: excluded('food_id'),
          barcode: excluded('barcode'),
          updatedAt: new Date(),
        },
        setWhere: eq(foodEntries.userId, userId),
      })
      .returning({ id: foodEntries.id });
    assertOwnedWrite(written.length, chunk.length);
  }
}

export const saveFoodEntry = (ex: Executor, userId: string, entry: FoodEntry) => insertFoodEntries(ex, userId, [entry]);

export async function deleteFoodEntry(ex: Executor, userId: string, id: string): Promise<void> {
  await ex.delete(foodEntries).where(and(eq(foodEntries.id, id), eq(foodEntries.userId, userId)));
}

/* ---------------- Targets ---------------- */

export async function getNutritionTargets(ex: Executor, userId: string): Promise<NutritionTargets> {
  const [row] = await ex.select().from(userNutritionTargets).where(eq(userNutritionTargets.userId, userId));
  if (!row) return {};
  const t: NutritionTargets = {};
  if (row.calories != null) t.calories = row.calories;
  if (row.proteinG != null) t.proteinG = row.proteinG;
  if (row.carbsG != null) t.carbsG = row.carbsG;
  if (row.fatG != null) t.fatG = row.fatG;
  if (row.proteinPerKg != null) t.proteinPerKg = row.proteinPerKg;
  if (row.fatPct != null) t.fatPct = row.fatPct;
  return t;
}

export async function saveNutritionTargets(ex: Executor, userId: string, t: NutritionTargets): Promise<void> {
  const values = {
    calories: t.calories ?? null,
    proteinG: t.proteinG ?? null,
    carbsG: t.carbsG ?? null,
    fatG: t.fatG ?? null,
    proteinPerKg: t.proteinPerKg ?? null,
    fatPct: t.fatPct ?? null,
  };
  await ex
    .insert(userNutritionTargets)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: userNutritionTargets.userId, set: { ...values, updatedAt: new Date() } });
}
