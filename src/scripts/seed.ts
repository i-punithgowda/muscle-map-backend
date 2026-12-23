/**
 * Loads a programme definition (see src/seeds/my-ppl.ts) into the database and makes it active.
 *
 *   npm run db:seed                                  # src/seeds/my-ppl.ts
 *   npm run db:seed -- src/seeds/other.ts            # another seed file
 *   npm run db:seed -- --force                       # overwrite the version if it already exists
 *   npm run db:seed -- --no-activate                 # load it without switching the active programme
 *   npm run db:seed -- --user someone@example.com    # load it into another account (default: ADMIN_EMAIL)
 *
 * Only this programme (and any custom exercises it declares) is touched: logged
 * sessions, other programmes and settings are left alone. The account must exist:
 * sign up in the app first.
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { eq, max } from 'drizzle-orm';
import { db, pool, type Tx } from '../db/client.ts';
import { programmeVersions } from '../db/schema.ts';
import {
  DEFAULT_SETTINGS,
  exerciseSchema,
  programmeSchema,
  programmeVersionSchema,
  type Exercise,
  type ProgrammeDay,
  type ProgrammeVersion,
} from '../domain/schemas.ts';
import { insertExercises } from '../repositories/exercises.ts';
import { saveProgramme, writeVersion } from '../repositories/programmes.ts';
import { getState, saveState } from '../repositories/state.ts';
import { findUserByEmail } from '../repositories/users.ts';
import { env } from '../env.ts';
import { WEEKDAYS, type ProgrammeSeed } from './seedFormat.ts';

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    force: { type: 'boolean', default: false },
    'no-activate': { type: 'boolean', default: false },
    user: { type: 'string' },
  },
});
const file = resolve(positionals[0] ?? 'src/seeds/my-ppl.ts');

try {
  const seed = ((await import(pathToFileURL(file).href)) as { default?: ProgrammeSeed }).default;
  if (!seed) throw new Error(`${file} has no default export`);
  await run(seed);
} catch (err) {
  console.error(`Seed failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}

async function run(seed: ProgrammeSeed) {
  const email = flags.user ?? env.ADMIN_EMAIL;
  if (!email) throw new Error('Say which account to load it into: --user you@example.com (or set ADMIN_EMAIL in .env)');
  const user = await findUserByEmail(db, email);
  if (!user) throw new Error(`No account for ${email}. Sign up in the app first, then run the seed again.`);
  const userId = user.id;
  const now = new Date().toISOString();
  const programme = programmeSchema.parse({ id: seed.programmeId, name: seed.name, split: seed.split, createdAt: now });
  const customExercises = (seed.customExercises ?? []).map((e) => exerciseSchema.parse({ ...e, builtIn: false }) as Exercise);

  await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(programmeVersions).where(eq(programmeVersions.id, seed.versionId));
    if (existing && !flags.force) {
      console.log(`"${seed.name}" V${existing.number} is already in the database. Re-run with --force to overwrite it.`);
      return;
    }
    const number = existing?.number ?? (await nextVersionNumber(tx, seed.programmeId));
    const version = programmeVersionSchema.parse(toVersion(seed, number, now)) as ProgrammeVersion;

    await saveProgramme(tx, userId, programme);
    await insertExercises(tx, userId, customExercises);
    await writeVersion(tx, userId, version);

    const state = (await getState(tx, userId)) ?? { activeVersionId: null, settings: DEFAULT_SETTINGS };
    const activate = !flags['no-activate'];
    await saveState(tx, userId, activate ? { ...state, activeVersionId: version.id } : state);

    const trainingDays = version.days.filter((d) => !d.rest);
    console.log(`${existing ? 'Updated' : 'Created'} "${programme.name}" V${number}${activate ? ' (active)' : ''} for ${user.email}:`);
    version.days.forEach((d, i) =>
      console.log(`  ${WEEKDAYS[i]}  ${d.rest ? 'Rest' : `${d.name} — ${d.exercises.length} exercises`}`),
    );
    console.log(
      `${trainingDays.length} training days, ${trainingDays.reduce((n, d) => n + d.exercises.length, 0)} planned exercises` +
        (customExercises.length ? `, ${customExercises.length} custom exercises` : '') +
        '.',
    );
  });
}

function toVersion(seed: ProgrammeSeed, number: number, createdAt: string): ProgrammeVersion {
  const days = WEEKDAYS.map((weekday, dayIndex): ProgrammeDay => {
    const day = seed.week[weekday];
    if (day === 'rest') return { rest: true, name: 'Rest', type: 'Custom', exercises: [] };
    return {
      rest: false,
      name: day.name,
      type: day.type,
      exercises: day.exercises.map(([exerciseId, targetSets, repMin, repMax, startKg], i) => ({
        id: `${seed.versionId}-${dayIndex}-${i}`,
        exerciseId,
        targetSets,
        repMin,
        repMax,
        ...(startKg !== undefined && { targetWeightKg: startKg }),
      })),
    };
  });
  return { id: seed.versionId, programmeId: seed.programmeId, number, createdAt, notes: seed.notes, days };
}

async function nextVersionNumber(tx: Tx, programmeId: string) {
  const [row] = await tx
    .select({ n: max(programmeVersions.number) })
    .from(programmeVersions)
    .where(eq(programmeVersions.programmeId, programmeId));
  return (row?.n ?? 0) + 1;
}
