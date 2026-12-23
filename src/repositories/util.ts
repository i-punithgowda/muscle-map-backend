import { HttpError } from '../http/errors.ts';
import { sql } from 'drizzle-orm';

export function groupBy<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  }
  return map;
}

export function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** `excluded.<column>`: the value proposed for insertion, for use in ON CONFLICT DO UPDATE. */
export function excluded(column: string) {
  return sql.raw(`excluded.${column}`);
}

/**
 * Upserts use ON CONFLICT … DO UPDATE WHERE user_id = <me>, which skips rows owned by
 * someone else. Fewer rows back than sent means an id belongs to another account.
 */
export function assertOwnedWrite(written: number, sent: number): void {
  if (written !== sent) throw new HttpError(409, 'Could not save: that id is already used by another account.');
}
