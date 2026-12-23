import { defineConfig } from 'drizzle-kit';

// drizzle-kit doesn't read .env itself; load it when present.
try {
  process.loadEnvFile();
} catch {
  /* no .env file — rely on the real environment */
}

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_URL ?? '' },
  strict: true,
  verbose: true,
});
