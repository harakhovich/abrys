import type { LearnerProfile, Locale, Direction } from '../../domain/types';
import type { SqlDriver } from '../sqlDriver';
import { mapProfile, type ProfileRow } from './rows';

export async function getProfile(db: SqlDriver, id = 'default'): Promise<LearnerProfile | null> {
  const rows = await db.select<ProfileRow>('SELECT * FROM learner_profile WHERE id = $1', [id]);
  return rows[0] ? mapProfile(rows[0]) : null;
}

export async function upsertProfile(
  db: SqlDriver,
  input: {
    id?: string;
    displayName: string;
    uiLocale?: Locale;
    rigor?: number;
    abstraction?: number;
    direction?: Direction;
    socraticLevel?: number;
    goals?: string | null;
    now: string;
  },
): Promise<LearnerProfile> {
  const id = input.id ?? 'default';
  const existing = await getProfile(db, id);
  if (!existing) {
    await db.execute(
      `INSERT INTO learner_profile (id, display_name, ui_locale, rigor, abstraction, direction, socratic_level, goals, created_at, updated_at, remote_account_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,NULL)`,
      [
        id,
        input.displayName,
        input.uiLocale ?? 'en',
        input.rigor ?? 0.5,
        input.abstraction ?? 0.5,
        input.direction ?? 'top_down',
        input.socraticLevel ?? 2,
        input.goals ?? null,
        input.now,
      ],
    );
  } else {
    await db.execute(
      `UPDATE learner_profile SET display_name=$2, ui_locale=$3, rigor=$4, abstraction=$5, direction=$6, socratic_level=$7, goals=$8, updated_at=$9
       WHERE id=$1`,
      [
        id,
        input.displayName,
        input.uiLocale ?? existing.uiLocale,
        input.rigor ?? existing.rigor,
        input.abstraction ?? existing.abstraction,
        input.direction ?? existing.direction,
        input.socraticLevel ?? existing.socraticLevel,
        input.goals === undefined ? existing.goals : input.goals,
        input.now,
      ],
    );
  }
  const saved = await getProfile(db, id);
  if (!saved) throw new Error('profile missing after upsert');
  return saved;
}

export async function updateProfileName(db: SqlDriver, displayName: string, now: string): Promise<LearnerProfile> {
  await db.execute('UPDATE learner_profile SET display_name = $1, updated_at = $2 WHERE id = $3', [displayName, now, 'default']);
  const profile = await getProfile(db);
  if (!profile) throw new Error('Profile missing');
  return profile;
}
