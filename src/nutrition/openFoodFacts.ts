/**
 * Food search via Open Food Facts (https://world.openfoodfacts.org, open data, ODbL).
 * The server calls it on the app's behalf: results are cached, cleaned up into the
 * app's per-100 g shape, and nothing about the user is sent (only the search text).
 */
import { HttpError } from '../http/errors.ts';
import type { Nutrients } from '../domain/schemas.ts';

const SEARCH_URL = 'https://search.openfoodfacts.org/search';
const PRODUCT_URL = 'https://world.openfoodfacts.org/api/v2/product';
const USER_AGENT = 'MuscleMap/1.0 (self-hosted fitness app)';
const FIELDS = 'code,product_name,product_name_en,generic_name,brands,nutriments,serving_size,serving_quantity';
const TIMEOUT_MS = 8000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX = 500;

/** One search result, ready to log. `id` is stable per product. */
export interface FoodResult {
  id: string;
  name: string;
  brand?: string;
  per100g: Nutrients;
  servingG?: number;
  servingLabel?: string;
  barcode: string;
  source: 'off';
}

interface OffProduct {
  code?: string;
  product_name?: string;
  product_name_en?: string;
  generic_name?: string;
  brands?: string | string[];
  nutriments?: Record<string, unknown>;
  serving_size?: string;
  serving_quantity?: number | string;
}

const cache = new Map<string, { at: number; value: FoodResult[] }>();

function cached(key: string): FoodResult[] | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function remember(key: string, value: FoodResult[]) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, { at: Date.now(), value });
}

function num(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
}

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/** "xx:tre-stelle" → "Tre Stelle"; "Amul, Gujarat" → "Amul". */
function cleanBrand(brands: OffProduct['brands']): string | undefined {
  const first = (Array.isArray(brands) ? brands[0] : brands?.split(',')[0])?.trim();
  if (!first) return undefined;
  const raw = first.replace(/^[a-z]{2}:/, '');
  const slug = raw === raw.toLowerCase() && raw.includes('-');
  const text = slug ? raw.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : raw;
  return text.slice(0, 120) || undefined;
}

/** Products without calories and all three macros per 100 g are left out: they can't be counted. */
export function normalizeProduct(p: OffProduct): FoodResult | null {
  const code = p.code?.trim();
  const name = (p.product_name || p.product_name_en || p.generic_name)?.trim();
  if (!code || !/^\d{4,20}$/.test(code) || !name) return null;
  const n = p.nutriments ?? {};
  const kj = num(n['energy-kj_100g']) ?? num(n['energy_100g']);
  const kcal = num(n['energy-kcal_100g']) ?? (kj != null ? kj / 4.184 : undefined);
  const protein = num(n['proteins_100g']);
  const carbs = num(n['carbohydrates_100g']);
  const fat = num(n['fat_100g']);
  const fiber = num(n['fiber_100g']);
  if (kcal == null || protein == null || carbs == null || fat == null) return null;
  // Bad data (e.g. per-pack values typed as per-100 g): skip rather than mislead.
  if (kcal < 0 || kcal > 950 || [protein, carbs, fat].some((g) => g < 0 || g > 100) || protein + carbs + fat > 105) return null;

  const per100g: Nutrients = { kcal: Math.round(kcal), protein: round(protein), carbs: round(carbs), fat: round(fat) };
  if (fiber != null && fiber >= 0 && fiber <= 100) per100g.fiber = round(fiber);

  const result: FoodResult = { id: `off-${code}`, name: name.slice(0, 200), per100g, barcode: code, source: 'off' };
  const brand = cleanBrand(p.brands);
  if (brand) result.brand = brand;
  const servingG = num(p.serving_quantity);
  if (servingG != null && servingG >= 1 && servingG <= 2000) {
    result.servingG = round(servingG);
    const label = p.serving_size?.trim();
    if (label) result.servingLabel = label.slice(0, 80);
  }
  return result;
}

async function getJson(url: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new HttpError(502, "Can't reach the food database right now. Try again, or add the food yourself.");
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new HttpError(502, `The food database answered with an error (HTTP ${res.status}). Try again in a minute.`);
  return res.json();
}

/** Text search, or a barcode lookup when the query is all digits. */
export async function searchFoods(query: string): Promise<FoodResult[]> {
  const q = query.trim().replace(/\s+/g, ' ').slice(0, 100);
  const key = q.toLowerCase();
  const hit = cached(key);
  if (hit) return hit;

  let results: FoodResult[];
  if (/^\d{8,14}$/.test(q)) {
    const data = (await getJson(`${PRODUCT_URL}/${q}.json?fields=${FIELDS}`)) as { product?: OffProduct } | null;
    const one = data?.product ? normalizeProduct({ ...data.product, code: data.product.code ?? q }) : null;
    results = one ? [one] : [];
  } else {
    const params = new URLSearchParams({ q, page_size: '40', langs: 'en', fields: FIELDS });
    const data = (await getJson(`${SEARCH_URL}?${params}`)) as { hits?: OffProduct[] } | null;
    const seen = new Set<string>();
    results = [];
    for (const p of data?.hits ?? []) {
      const r = normalizeProduct(p);
      if (!r || seen.has(r.id)) continue;
      seen.add(r.id);
      results.push(r);
      if (results.length === 25) break;
    }
  }
  remember(key, results);
  return results;
}
