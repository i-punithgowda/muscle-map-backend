import { sql } from 'drizzle-orm';
import { createApp } from './app.ts';
import { db, pool } from './db/client.ts';
import { env } from './env.ts';
import { ensureConfiguredAdmin } from './repositories/users.ts';

try {
  await db.execute(sql`select 1`);
} catch (err) {
  console.error(`Cannot connect to PostgreSQL: ${describeDbError(err)}`);
  console.error('Check DATABASE_URL in backend/.env and that the database is running.');
  process.exit(1);
}

// Accounts arrived in migration 0002: refuse to start (rather than fail every request) until it's applied.
const { rows: tables } = await db.execute<{ ready: boolean }>(sql`select to_regclass('public.users') is not null as ready`);
if (!tables[0]?.ready) {
  console.error('The database needs updating for accounts: run `npm run db:migrate` in backend/, then start the API again.');
  process.exit(1);
}
await ensureConfiguredAdmin(db);
if (!env.ADMIN_EMAIL) console.warn('ADMIN_EMAIL is not set: the first account to sign up becomes the admin.');

/** drizzle wraps driver errors ("Failed query: …"); the useful reason is in `cause`. */
function describeDbError(err: unknown): string {
  let e: unknown = err;
  while (e instanceof Error && e.cause instanceof Error) e = e.cause;
  if (!(e instanceof Error)) return String(e);
  const code = (e as { code?: string }).code;
  // AggregateError (e.g. ECONNREFUSED on both IPv4 and IPv6) has an empty message.
  const message = e.message || (e instanceof AggregateError ? e.errors.map((x: Error) => x.message).join('; ') : '');
  return [code, message].filter(Boolean).join(': ') || e.name;
}

const app = createApp({ corsOrigins: env.CORS_ORIGIN, trustProxy: env.TRUST_PROXY });
const server = app.listen(env.PORT, env.HOST, () => {
  console.log(`MuscleMap API listening on http://${env.HOST}:${env.PORT}/api`);
});
server.on('error', (err) => {
  console.error(`Server error: ${err.message}`);
  process.exit(1);
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down…`);
  server.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
