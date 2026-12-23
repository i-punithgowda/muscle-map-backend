import { z } from 'zod';

const envSchema = z.object({
  DATABASE_URL: z
    .string()
    .trim()
    .min(1, 'DATABASE_URL is required (see backend/.env.example)')
    .refine((v) => /^postgres(ql)?:\/\//.test(v), 'DATABASE_URL must start with postgres:// or postgresql://'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().trim().min(1).default('127.0.0.1'),
  /** This address always gets the admin role (and claims data saved before accounts existed). */
  ADMIN_EMAIL: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v.toLowerCase() : undefined)),
  /** OAuth client ID for "Sign in with Google". Unset = Google sign-in is hidden. */
  GOOGLE_CLIENT_ID: z.string().trim().optional().transform((v) => v || undefined),
  /** Send the session cookie only over HTTPS. Turn on when the app is served over HTTPS. */
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /** How long a sign-in lasts without being used. */
  SESSION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  /**
   * Which proxies to trust for the client's IP (rate limiting), in Express "trust proxy" syntax.
   * Directly behind a local nginx: "loopback". In Docker behind the host's nginx the request
   * arrives from the Docker network, so use "loopback,uniquelocal" (docker-compose.yml sets this).
   */
  TRUST_PROXY: z.string().trim().min(1).default('loopback'),
  CORS_ORIGIN: z
    .string()
    .optional()
    .transform((v) =>
      (v ?? '')
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    ),
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join('.') || 'env'}: ${i.message}`).join('\n');
    console.error(`Invalid environment configuration:\n${problems}`);
    process.exit(1);
  }
  return parsed.data;
}

export const env = loadEnv();
