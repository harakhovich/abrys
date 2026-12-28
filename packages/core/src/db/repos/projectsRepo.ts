import type { Project } from '../../domain/types';
import { withProjectChatModel } from '../../llm/modelOverrides';
import type { ModelRef } from '../../llm/registry';
import { ulid } from '../../domain/ulid';
import { validateProjectContext } from '../../domain/projectContext';
import type { SqlDriver, SqlValue } from '../sqlDriver';
import { mapProject, type ProjectRow } from './rows';

// Explicit columns only. Do not use SELECT * here: it would load
// projects.memory_json into ordinary project lists.
const columns = `id, title, icon, color, instructions, default_provider_id, default_model,
  pinned, archived, model_overrides_json, created_at, updated_at`;

async function insertProjectInstructionsHistory(
  db: SqlDriver,
  projectId: string,
  instructions: string,
  now: string,
): Promise<void> {
  await db.execute(
    'INSERT INTO project_instructions_history (id, project_id, instructions, created_at) VALUES ($1,$2,$3,$4)',
    [ulid(), projectId, instructions, now],
  );
}

export async function createProject(
  db: SqlDriver,
  input: { title: string; instructions?: string; icon?: string; now: string },
): Promise<Project> {
  const { instructions = '' } = input;
  validateProjectContext(instructions, false);
  const id = ulid();
  return db.transaction(async (tx) => {
    await tx.execute(
      `INSERT INTO projects (id, title, icon, instructions, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$5)`,
      [id, input.title, input.icon ?? '', instructions, input.now],
    );
    if (instructions) await insertProjectInstructionsHistory(tx, id, instructions, input.now);
    const project = await getProject(tx, id);
    if (!project) throw new Error('project missing after insert');
    return project;
  });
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

export interface ProjectContextRecord {
  instructions: string;
  contextEnabled: boolean;
  archived: boolean;
}

interface ProjectContextRow {
  instructions: string;
  context_enabled: number;
  archived: number;
}

/**
 * Read only the fields used by the project context feature. Ordinary
 * project reads do not select context_enabled or memory_json.
 */
export async function getProjectContext(db: SqlDriver, id: string): Promise<ProjectContextRecord | null> {
  const rows = await db.select<ProjectContextRow>(
    'SELECT instructions, context_enabled, archived FROM projects WHERE id = $1',
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  return { instructions: row.instructions, contextEnabled: row.context_enabled === 1, archived: row.archived === 1 };
}

export async function updateProjectContext(
  db: SqlDriver,
  id: string,
  input: { instructions: string; enabled: boolean; now: string },
): Promise<ProjectContextRecord> {
  return db.transaction(async (tx) => {
    const current = await getProjectContext(tx, id);
    if (!current) throw new Error(`project not found: ${id}`);
    if (current.instructions === input.instructions && current.contextEnabled === input.enabled) {
      return current;
    }
    await tx.execute('UPDATE projects SET instructions = $2, context_enabled = $3, updated_at = $4 WHERE id = $1', [
      id,
      input.instructions,
      input.enabled ? 1 : 0,
      input.now,
    ]);
    if (input.instructions !== current.instructions) {
      await insertProjectInstructionsHistory(tx, id, input.instructions, input.now);
    }
    return { instructions: input.instructions, contextEnabled: input.enabled, archived: current.archived };
  });
}

export async function updateProject(
  db: SqlDriver,
  id: string,
  patch: Partial<Pick<Project, 'title' | 'instructions' | 'pinned' | 'archived' | 'icon' | 'modelOverridesJson'>> & {
    now: string;
  },
): Promise<Project> {
  return db.transaction(async (tx) => {
    const current = await getProjectContext(tx, id);
    if (!current) throw new Error(`project not found: ${id}`);
    // Write only patched fields. An unpatched column keeps its current
    // stored value, so a rename cannot overwrite a newer context save.
    const assignments: string[] = [];
    const params: SqlValue[] = [id];
    const set = (column: string, value: SqlValue) => {
      params.push(value);
      assignments.push(`${column}=$${params.length}`);
    };
    if (patch.title !== undefined) set('title', patch.title);
    const { instructions } = patch;
    if (instructions !== undefined) {
      validateProjectContext(instructions, current.contextEnabled);
      set('instructions', instructions);
    }
    if (patch.pinned !== undefined) set('pinned', patch.pinned ? 1 : 0);
    if (patch.archived !== undefined) set('archived', patch.archived ? 1 : 0);
    if (patch.icon !== undefined) set('icon', patch.icon);
    if (patch.modelOverridesJson !== undefined) set('model_overrides_json', patch.modelOverridesJson);
    set('updated_at', patch.now);
    await tx.execute(`UPDATE projects SET ${assignments.join(', ')} WHERE id=$1`, params);
    if (instructions !== undefined && instructions !== current.instructions) {
      await insertProjectInstructionsHistory(tx, id, instructions, patch.now);
    }
    const next = await getProject(tx, id);
    if (!next) throw new Error('project missing after update');
    return next;
  });
}
