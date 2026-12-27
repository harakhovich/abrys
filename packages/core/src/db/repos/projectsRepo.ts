import type { Project } from '../../domain/types';
import { withProjectChatModel } from '../../llm/modelOverrides';
import type { ModelRef } from '../../llm/registry';
import { ulid } from '../../domain/ulid';
import type { SqlDriver } from '../sqlDriver';
import { mapProject, type ProjectRow } from './rows';

const columns = `id, title, icon, color, instructions, default_provider_id, default_model,
  pinned, archived, model_overrides_json, created_at, updated_at`;

export async function createProject(
  db: SqlDriver,
  input: { title: string; instructions?: string; icon?: string; now: string },
): Promise<Project> {
  const instructions = (input.instructions ?? '').slice(0, 8000);
  const id = ulid();
  await db.execute(
    `INSERT INTO projects (id, title, icon, instructions, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$5)`,
    [id, input.title, input.icon ?? '', instructions, input.now],
  );
  if (instructions) {
    await db.execute(
      'INSERT INTO project_instructions_history (id, project_id, instructions, created_at) VALUES ($1,$2,$3,$4)',
      [ulid(), id, instructions, input.now],
    );
  }
  const project = await getProject(db, id);
  if (!project) throw new Error('project missing after insert');
  return project;
}

export async function getProject(db: SqlDriver, id: string): Promise<Project | null> {
  const rows = await db.select<ProjectRow>(`SELECT ${columns} FROM projects WHERE id = $1`, [id]);
  return rows[0] ? mapProject(rows[0]) : null;
}

export async function listProjects(db: SqlDriver): Promise<Project[]> {
  const rows = await db.select<ProjectRow>(
    `SELECT ${columns} FROM projects WHERE archived = 0 ORDER BY pinned DESC, updated_at DESC`,
  );
  return rows.map(mapProject);
}

export async function setProjectChatModel(db: SqlDriver, id: string, ref: ModelRef | null, now: string, role: 'chat' | 'thread' = 'chat') {
  await db.transaction(async (tx) => {
    const current = await getProject(tx, id);
    if (!current) throw new Error('project not found');
    const raw = withProjectChatModel(current.modelOverridesJson, ref, role);
    await tx.execute('UPDATE projects SET model_overrides_json=$2, updated_at=$3 WHERE id=$1', [id, raw, now]);
  });
}

export async function updateProject(
  db: SqlDriver,
  id: string,
  patch: Partial<Pick<Project, 'title' | 'instructions' | 'pinned' | 'archived' | 'icon' | 'modelOverridesJson'>> & {
    now: string;
  },
): Promise<Project> {
  const current = await getProject(db, id);
  if (!current) throw new Error(`project not found: ${id}`);
  const instructions = patch.instructions === undefined ? current.instructions : patch.instructions.slice(0, 8000);
  await db.execute(
    `UPDATE projects SET title=$2, instructions=$3, pinned=$4, archived=$5, icon=$6, model_overrides_json=$7, updated_at=$8 WHERE id=$1`,
    [
      id,
      patch.title ?? current.title,
      instructions,
      (patch.pinned ?? current.pinned) ? 1 : 0,
      (patch.archived ?? current.archived) ? 1 : 0,
      patch.icon ?? current.icon,
      patch.modelOverridesJson === undefined ? current.modelOverridesJson : patch.modelOverridesJson,
      patch.now,
    ],
  );
  if (patch.instructions !== undefined && patch.instructions !== current.instructions) {
    await db.execute(
      'INSERT INTO project_instructions_history (id, project_id, instructions, created_at) VALUES ($1,$2,$3,$4)',
      [ulid(), id, instructions, patch.now],
    );
  }
  const next = await getProject(db, id);
  if (!next) throw new Error('project missing after update');
  return next;
}
