import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { env } from '../env.ts';
import * as schema from './schema.ts';

export const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 10 });

pool.on('error', (err) => {
  // An idle client lost its connection; the pool replaces it. Log instead of crashing.
  console.error('[db] idle client error:', err.message);
});

export const db = drizzle(pool, { schema });

export type Db = typeof db;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** Anything queries can run on: the pool-backed db or an open transaction. */
export type Executor = Db | Tx;
