import { connectionKey } from './graph';
import { z } from 'zod';
import type { SqlDriver } from '../db/sqlDriver';
import { knowledgeSourceRefKey } from './sourceState';
import type {
  KnowledgeCard,
  KnowledgeConnection,
  KnowledgeMaterialSavedSelection,
  KnowledgeMaterialScopeState,
  KnowledgeNote,
  KnowledgeScope,
  KnowledgeSourceRef,
} from './types';

/**
 * Internal Knowledge V1 storage.
 *
 * Reads and writes take projectId explicitly. The caller passes the
 * transaction driver to every write primitive. SQL columns are
 * authoritative. Payload JSON stores only non-column fields and a
 * schemaVersion of 1. A missing record reads as null. A present
 * record with bad stored data throws KnowledgeCorruptDataError.
 */

export class KnowledgeCorruptDataError extends Error {
  readonly code = 'corrupt-data' as const;
  constructor() {
    super('Knowledge stored data is corrupt.');
    this.name = 'KnowledgeCorruptDataError';
  }
}

export class KnowledgeScopeError extends Error {
  readonly code = 'invalid-scope' as const;
  constructor() {
    super('Knowledge note scope card does not exist in the project.');
    this.name = 'KnowledgeScopeError';
  }
}

export type KnowledgeGraphState = Readonly<{ revision: number }>;

export type KnowledgeStreamCheckpoint = Readonly<{
  revision: number;
  sourceVersions: Readonly<Record<string, string>>;
}>;

const GRAPH_STATE_KEY = 'graph';
const STREAM_STATE_PREFIX = 'stream/';
const MATERIAL_SCOPE_STATE_PREFIX = 'material-scope/';
const SUMMARY_EVIDENCE_STATE_PREFIX = 'evidence/summary/';
const NOTE_EVIDENCE_STATE_PREFIX = 'evidence/note/';

const nonEmpty = z.string().min(1);
const text = z.string();
const revision = z.number().int().safe().min(1);
const stateRevision = z.number().int().safe().min(0);

const spanSchema = z
  .object({ start: z.number().int().safe().min(0), end: z.number().int().safe().min(0) })
  .strict()
  .refine((span) => span.end >= span.start);

const sourceRefSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('message'),
      chatId: z.string().min(1).nullable(),
      documentMaterialId: z.string().min(1).optional(),
      threadId: nonEmpty,
      messageId: nonEmpty,
      version: nonEmpty,
      span: spanSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('passage'),
      materialId: nonEmpty,
      version: nonEmpty,
      page: z.number().int().safe().min(1),
      span: spanSchema,
    })
    .strict(),
]);

const discussionSchema = z
  .object({ summary: text, sources: z.array(sourceRefSchema) })
  .strict();

const summarySchema = z
  .object({
    markdown: text,
    openQuestions: z.array(text),
    generatedFromRevision: revision,
    sources: z.array(sourceRefSchema),
  })
  .strict();

const DANGEROUS_RECORD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// Zod record parsing drops a __proto__ key. Reject dangerous keys
// before that parse runs. The check runs for stored payloads and
// for write inputs, so a dangerous key never reaches storage.
function safeRecord<Value extends z.ZodTypeAny>(value: Value) {
  return z.preprocess((raw, ctx) => {
    if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const key of Object.keys(raw)) {
        if (DANGEROUS_RECORD_KEYS.has(key)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Dangerous record key.' });
          return undefined;
        }
      }
    }
    return raw;
  }, z.record(nonEmpty, value));
}

const sectionSchema = z
  .object({
    id: nonEmpty,
    title: text,
    markdown: text,
    cards: safeRecord(revision),
    connections: safeRecord(revision),
    citations: safeRecord(sourceRefSchema),
  })
  .strict();

const generatedAtSchema = z
  .string()
  .min(1)
  .refine((value) => !Number.isNaN(Date.parse(value)));

const scopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('project') }).strict(),
  z.object({ kind: z.literal('card'), cardId: nonEmpty }).strict(),
]);

const cardContentSchema = z
  .object({
    title: text,
    description: text,
    aliases: z.array(text),
    discussions: z.array(discussionSchema),
    summary: summarySchema.optional(),
  })
  .strict();

const cardPayloadSchema = cardContentSchema.extend({ schemaVersion: z.literal(1) }).strict();

const cardInputSchema = cardContentSchema
  .extend({
    id: nonEmpty,
    parentId: nonEmpty.nullable(),
    revision,
  })
  .strict();

const connectionContentSchema = z
  .object({
    directed: z.boolean(),
    label: text,
    explanation: text,
    origin: z.enum(['discussion', 'material', 'inference']),
    fromSources: z.array(sourceRefSchema),
    toSources: z.array(sourceRefSchema),
  })
  .strict();

const connectionPayloadSchema = connectionContentSchema
  .extend({ schemaVersion: z.literal(1) })
  .strict();

const connectionInputSchema = connectionContentSchema
  .extend({
    id: nonEmpty,
    fromId: nonEmpty,
    toId: nonEmpty,
    revision,
  })
  .strict();

const noteContentSchema = z
  .object({
    sections: z.array(sectionSchema),
    generatedAt: generatedAtSchema,
  })
  .strict();

const notePayloadSchema = noteContentSchema.extend({ schemaVersion: z.literal(1) }).strict();

const noteInputSchema = noteContentSchema
  .extend({
    scope: scopeSchema,
    revision,
  })
  .strict();

const graphStateContentSchema = z.object({}).strict();

const graphStatePayloadSchema = graphStateContentSchema
  .extend({ schemaVersion: z.literal(1) })
  .strict();

const graphStateInputSchema = graphStateContentSchema.extend({ revision: stateRevision }).strict();

const streamCheckpointContentSchema = z
  .object({
    sourceVersions: safeRecord(nonEmpty),
  })
  .strict();

const streamCheckpointPayloadSchema = streamCheckpointContentSchema
  .extend({ schemaVersion: z.literal(1) })
  .strict();

const streamCheckpointInputSchema = streamCheckpointContentSchema
  .extend({ revision: stateRevision })
  .strict();

const materialSavedSelectionSchema = z
  .object({
    kind: z.enum(['selection', 'anchor']),
    page: z.number().int().safe().min(1),
    span: spanSchema,
    text: z.string().min(1),
    version: nonEmpty,
  })
  .strict()
  .refine((selection) => selection.span.end > selection.span.start);

const materialScopeContentSchema = z
  .object({
    maxPage: z.number().int().safe().min(1),
    selections: z.array(materialSavedSelectionSchema),
  })
  .strict();

const materialScopePayloadSchema = materialScopeContentSchema
  .extend({ schemaVersion: z.literal(1) })
  .strict();

const materialScopeInputSchema = materialScopeContentSchema
  .extend({ materialId: nonEmpty, policyRevision: revision })
  .strict();

const evidenceEntrySchema = z
  .object({
    refs: z.array(sourceRefSchema),
    policyRevisions: safeRecord(revision),
  })
  .strict();

const summaryEvidencePayloadSchema = evidenceEntrySchema
  .extend({ schemaVersion: z.literal(1) })
  .strict();

const noteEvidenceContentSchema = z
  .object({
    sections: safeRecord(evidenceEntrySchema),
  })
  .strict();

const noteEvidencePayloadSchema = noteEvidenceContentSchema
  .extend({ schemaVersion: z.literal(1) })
  .strict();

const projectNotesSnapshotKey = 'notes-inputs/project';
const projectNotesSnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  publicationRevision: revision,
  refs: z.array(sourceRefSchema),
}).strict();

export async function getKnowledgeProjectNotesSnapshot(db: SqlDriver, projectId: string) {
  const rows = await db.select<StateRow>(
    'SELECT revision, payload_json FROM knowledge_state WHERE project_id = $1 AND state_key = $2',
    [projectId, projectNotesSnapshotKey],
  );
  return rows[0] ? parsePayload(rows[0].payload_json, projectNotesSnapshotSchema) : null;
}

export async function writeKnowledgeProjectNotesSnapshot(
  tx: SqlDriver, projectId: string, publicationRevision: number, refs: readonly KnowledgeSourceRef[],
): Promise<void> {
  const payload = parseInput(projectNotesSnapshotSchema, { schemaVersion: 1, publicationRevision, refs }, 'Invalid project notes inputs.');
  await upsertEvidenceState(tx, projectId, projectNotesSnapshotKey, JSON.stringify(payload));
}

type CardRow = {
  id: unknown;
  parent_id: unknown;
  revision: unknown;
  payload_json: unknown;
};

type ConnectionRow = {
  id: unknown;
  from_id: unknown;
  to_id: unknown;
  revision: unknown;
  payload_json: unknown;
};

type NoteRow = {
  scope_key: unknown;
  publication_revision: unknown;
  payload_json: unknown;
};

type StateRow = {
  revision: unknown;
  payload_json: unknown;
};

function corrupt(): never {
  throw new KnowledgeCorruptDataError();
}

function parsePayload<T extends z.ZodTypeAny>(raw: unknown, schema: T): z.infer<T> {
  try {
    if (typeof raw !== 'string') corrupt();
    return schema.parse(JSON.parse(raw as string));
  } catch {
    corrupt();
  }
}

function parseInput<T extends z.ZodTypeAny>(schema: T, value: unknown, message: string): z.infer<T> {
  try {
    return schema.parse(value);
  } catch {
    throw new Error(message);
  }
}

function requireId(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) corrupt();
  return value;
}

function requireParentId(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value === 'string' && value.length > 0) return value;
  corrupt();
}

function requireColumnRevision(value: unknown, minimum: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) corrupt();
  return value;
}

function scopeKey(scope: KnowledgeScope): string {
  return scope.kind === 'project' ? 'project' : `card/${scope.cardId}`;
}

function streamStateKey(streamKey: string): string {
  if (streamKey.length === 0) throw new Error('Stream key must not be empty.');
  return `${STREAM_STATE_PREFIX}${streamKey}`;
}

function materialScopeStateKey(materialId: string): string {
  if (materialId.length === 0) throw new Error('Material ID must not be empty.');
  return `${MATERIAL_SCOPE_STATE_PREFIX}${materialId}`;
}

function materialSelectionKey(selection: KnowledgeMaterialSavedSelection): string {
  return JSON.stringify([
    selection.page,
    selection.span.start,
    selection.span.end,
    selection.text,
    selection.version,
  ]);
}

function decodeCardRow(row: CardRow): KnowledgeCard {
  const { schemaVersion: _schemaVersion, ...content } = parsePayload(row.payload_json, cardPayloadSchema);
  return {
    id: requireId(row.id),
    parentId: requireParentId(row.parent_id),
    ...content,
    revision: requireColumnRevision(row.revision, 1),
  };
}

function decodeConnectionRow(row: ConnectionRow): KnowledgeConnection {
  const { schemaVersion: _schemaVersion, ...content } = parsePayload(row.payload_json, connectionPayloadSchema);
  return {
    id: requireId(row.id),
    fromId: requireId(row.from_id),
    toId: requireId(row.to_id),
    ...content,
    revision: requireColumnRevision(row.revision, 1),
  };
}

function decodeNoteRow(row: NoteRow, scope: KnowledgeScope): KnowledgeNote {
  // The scope key is authoritative. It must match the requested scope.
  if (row.scope_key !== scopeKey(scope)) corrupt();
  const { schemaVersion: _schemaVersion, ...content } = parsePayload(row.payload_json, notePayloadSchema);
  return {
    scope,
    ...content,
    revision: requireColumnRevision(row.publication_revision, 1),
  };
}

export async function getKnowledgeCard(db: SqlDriver, projectId: string, id: string): Promise<KnowledgeCard | null> {
  const rows = await db.select<CardRow>(
    'SELECT id, parent_id, revision, payload_json FROM knowledge_cards WHERE project_id = $1 AND id = $2',
    [projectId, id],
  );
  const row = rows[0];
  return row ? decodeCardRow(row) : null;
}

export async function getKnowledgeConnection(
  db: SqlDriver,
  projectId: string,
  id: string,
): Promise<KnowledgeConnection | null> {
  const rows = await db.select<ConnectionRow>(
    'SELECT id, from_id, to_id, revision, payload_json FROM knowledge_connections WHERE project_id = $1 AND id = $2',
    [projectId, id],
  );
  const row = rows[0];
  return row ? decodeConnectionRow(row) : null;
}

export async function getKnowledgeNote(
  db: SqlDriver,
  projectId: string,
  scope: KnowledgeScope,
): Promise<KnowledgeNote | null> {
  if (scope.kind === 'card') {
    const owners = await db.select<{ id: string }>(
      'SELECT id FROM knowledge_cards WHERE project_id = $1 AND id = $2',
      [projectId, scope.cardId],
    );
    if (!owners[0]) return null;
  }
  const rows = await db.select<NoteRow>(
    'SELECT scope_key, publication_revision, payload_json FROM knowledge_notes WHERE project_id = $1 AND scope_key = $2',
    [projectId, scopeKey(scope)],
  );
  const row = rows[0];
  return row ? decodeNoteRow(row, scope) : null;
}

export async function listKnowledgeCards(db: SqlDriver, projectId: string): Promise<readonly KnowledgeCard[]> {
  const rows = await db.select<CardRow>(
    'SELECT id, parent_id, revision, payload_json FROM knowledge_cards WHERE project_id = $1 ORDER BY id ASC',
    [projectId],
  );
  return rows.map(decodeCardRow);
}

export async function listKnowledgeConnections(
  db: SqlDriver,
  projectId: string,
): Promise<readonly KnowledgeConnection[]> {
  const rows = await db.select<ConnectionRow>(
    'SELECT id, from_id, to_id, revision, payload_json FROM knowledge_connections WHERE project_id = $1 ORDER BY id ASC',
    [projectId],
  );
  return rows.map(decodeConnectionRow);
}

const CONNECTION_FEEDBACK_PREFIX = 'connection-feedback/';

export function knowledgeConnectionFeedbackKey(connection: KnowledgeConnection): string {
  return CONNECTION_FEEDBACK_PREFIX + connectionKey(connection);
}

export async function listKnowledgeConnectionFeedback(db: SqlDriver, projectId: string): Promise<ReadonlySet<string>> {
  const rows = await db.select<{ state_key: string }>(
    'SELECT state_key FROM knowledge_state WHERE project_id = $1 AND state_key LIKE $2',
    [projectId, CONNECTION_FEEDBACK_PREFIX + '%'],
  );
  return new Set(rows.map((row) => row.state_key));
}

const suppressedRelationSchema = z.object({
  fromId: nonEmpty, toId: nonEmpty, fromSources: z.array(sourceRefSchema), toSources: z.array(sourceRefSchema),
}).strict();

const connectionFeedbackSchema = z.object({
  schemaVersion: z.literal(1), relation: suppressedRelationSchema.optional(),
}).strict();

export type KnowledgeSuppressedRelation = Readonly<{
  fromId: string; toId: string; fromSources: readonly KnowledgeSourceRef[]; toSources: readonly KnowledgeSourceRef[];
}>;

export async function listKnowledgeSuppressedRelations(
  db: SqlDriver, projectId: string,
): Promise<readonly KnowledgeSuppressedRelation[]> {
  const rows = await db.select<{ payload_json: string }>(
    'SELECT payload_json FROM knowledge_state WHERE project_id = $1 AND state_key LIKE $2',
    [projectId, CONNECTION_FEEDBACK_PREFIX + '%'],
  );
  return rows.flatMap(({ payload_json }) => {
    const { relation } = parsePayload(payload_json, connectionFeedbackSchema);
    return relation ? [relation] : [];
  });
}

export async function listActiveKnowledgeConnections(db: SqlDriver, projectId: string): Promise<readonly KnowledgeConnection[]> {
  const connections = await listKnowledgeConnections(db, projectId);
  const feedback = await listKnowledgeConnectionFeedback(db, projectId);
  return connections.filter((connection) => !feedback.has(knowledgeConnectionFeedbackKey(connection)));
}

export async function setKnowledgeConnectionSuppressed(
  db: SqlDriver,
  projectId: string,
  connectionId: string,
  suppressed: boolean,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const connections = await listKnowledgeConnections(tx, projectId);
    const connection = connections.find(({ id }) => id === connectionId);
    if (!connection) return false;
    const key = knowledgeConnectionFeedbackKey(connection);
    const feedback = await listKnowledgeConnectionFeedback(tx, projectId);
    if (feedback.has(key) === suppressed) return true;
    if (suppressed) {
      await tx.execute(
        'INSERT INTO knowledge_state (project_id, state_key, revision, payload_json) VALUES ($1, $2, 1, $3)',
        [projectId, key, JSON.stringify({ schemaVersion: 1, relation: {
          fromId: connection.fromId, toId: connection.toId, fromSources: connection.fromSources, toSources: connection.toSources,
        } })],
      );
    } else {
      await tx.execute('DELETE FROM knowledge_state WHERE project_id = $1 AND state_key = $2', [projectId, key]);
    }
    const graph = await getKnowledgeGraphState(tx, projectId);
    await writeKnowledgeGraphState(tx, projectId, { revision: graph.revision + 1 });
    return true;
  });
}

function parseScopeKey(scopeKey: unknown): KnowledgeScope {
  if (scopeKey === 'project') return { kind: 'project' };
  if (typeof scopeKey === 'string' && scopeKey.startsWith('card/') && scopeKey.length > 5) {
    return { kind: 'card', cardId: scopeKey.slice(5) };
  }
  corrupt();
}

export async function listKnowledgeNotes(db: SqlDriver, projectId: string): Promise<readonly KnowledgeNote[]> {
  const rows = await db.select<NoteRow>(
    'SELECT scope_key, publication_revision, payload_json FROM knowledge_notes WHERE project_id = $1 ORDER BY scope_key ASC',
    [projectId],
  );
  return rows.map((row) => decodeNoteRow(row, parseScopeKey(row.scope_key)));
}

export type KnowledgeStoredStreamCheckpoint = Readonly<{
  streamKey: string;
  revision: number;
  sourceVersions: Readonly<Record<string, string>>;
}>;

export async function listKnowledgeStreamCheckpoints(
  db: SqlDriver,
  projectId: string,
): Promise<readonly KnowledgeStoredStreamCheckpoint[]> {
  const rows = await db.select<{ state_key: string; revision: unknown; payload_json: unknown }>(
    `SELECT state_key, revision, payload_json FROM knowledge_state
     WHERE project_id = $1 AND state_key LIKE 'stream/%' ORDER BY state_key ASC`,
    [projectId],
  );
  const checkpoints: KnowledgeStoredStreamCheckpoint[] = [];
  for (const row of rows) {
    if (typeof row.state_key !== 'string' || !row.state_key.startsWith(`${STREAM_STATE_PREFIX}`) || row.state_key.length <= STREAM_STATE_PREFIX.length) {
      corrupt();
    }
    const { schemaVersion: _schemaVersion, ...content } = parsePayload(row.payload_json, streamCheckpointPayloadSchema);
    checkpoints.push({
      streamKey: row.state_key.slice(STREAM_STATE_PREFIX.length),
      revision: requireColumnRevision(row.revision, 0),
      ...content,
    });
  }
  return checkpoints;
}

export async function deleteKnowledgeCard(tx: SqlDriver, projectId: string, id: string): Promise<void> {
  await tx.execute('DELETE FROM knowledge_cards WHERE project_id = $1 AND id = $2', [projectId, id]);
}

export async function deleteKnowledgeConnection(tx: SqlDriver, projectId: string, id: string): Promise<void> {
  await tx.execute('DELETE FROM knowledge_connections WHERE project_id = $1 AND id = $2', [projectId, id]);
}

export async function deleteKnowledgeNote(tx: SqlDriver, projectId: string, scope: KnowledgeScope): Promise<void> {
  await tx.execute(
    'DELETE FROM knowledge_notes WHERE project_id = $1 AND scope_key = $2',
    [projectId, scopeKey(scope)],
  );
}

export async function getKnowledgeGraphState(db: SqlDriver, projectId: string): Promise<KnowledgeGraphState> {
  const rows = await db.select<StateRow>(
    'SELECT revision, payload_json FROM knowledge_state WHERE project_id = $1 AND state_key = $2',
    [projectId, GRAPH_STATE_KEY],
  );
  const row = rows[0];
  if (!row) return { revision: 0 };
  parsePayload(row.payload_json, graphStatePayloadSchema);
  return { revision: requireColumnRevision(row.revision, 0) };
}

export async function getKnowledgeStreamCheckpoint(
  db: SqlDriver,
  projectId: string,
  streamKey: string,
): Promise<KnowledgeStreamCheckpoint> {
  const rows = await db.select<StateRow>(
    'SELECT revision, payload_json FROM knowledge_state WHERE project_id = $1 AND state_key = $2',
    [projectId, streamStateKey(streamKey)],
  );
  const row = rows[0];
  if (!row) return { revision: 0, sourceVersions: {} };
  const { schemaVersion: _schemaVersion, ...content } = parsePayload(row.payload_json, streamCheckpointPayloadSchema);
  return {
    revision: requireColumnRevision(row.revision, 0),
    ...content,
  };
}

function decodeMaterialScopeRow(row: StateRow, materialId: string): KnowledgeMaterialScopeState {
  const { schemaVersion: _schemaVersion, ...content } = parsePayload(
    row.payload_json,
    materialScopePayloadSchema,
  );
  return {
    materialId,
    policyRevision: requireColumnRevision(row.revision, 1),
    ...content,
  };
}

/**
 * Read the persisted material scope for one project.
 * A missing row returns null. The row revision is the
 * policy revision. The state key names the material.
 */
export async function getKnowledgeMaterialScopeState(
  db: SqlDriver,
  projectId: string,
  materialId: string,
): Promise<KnowledgeMaterialScopeState | null> {
  const rows = await db.select<StateRow>(
    'SELECT revision, payload_json FROM knowledge_state WHERE project_id = $1 AND state_key = $2',
    [projectId, materialScopeStateKey(materialId)],
  );
  const row = rows[0];
  return row ? decodeMaterialScopeRow(row, materialId) : null;
}

/**
 * List every persisted material scope in one project,
 * ordered by state key. A missing scope reads as no row.
 * The row revision is the policy revision.
 */
export async function listKnowledgeMaterialScopeStates(
  db: SqlDriver,
  projectId: string,
): Promise<readonly KnowledgeMaterialScopeState[]> {
  const rows = await db.select<{ state_key: string; revision: unknown; payload_json: unknown }>(
    `SELECT state_key, revision, payload_json FROM knowledge_state
      WHERE project_id = $1 AND state_key LIKE 'material-scope/%' ORDER BY state_key ASC`,
    [projectId],
  );
  const states: KnowledgeMaterialScopeState[] = [];
  for (const row of rows) {
    if (typeof row.state_key !== 'string' || !row.state_key.startsWith(MATERIAL_SCOPE_STATE_PREFIX)
      || row.state_key.length <= MATERIAL_SCOPE_STATE_PREFIX.length) {
      corrupt();
    }
    states.push(decodeMaterialScopeRow(row, row.state_key.slice(MATERIAL_SCOPE_STATE_PREFIX.length)));
  }
  return states;
}

export async function writeKnowledgeCard(tx: SqlDriver, projectId: string, card: KnowledgeCard): Promise<void> {
  const { id, parentId, revision, ...content } = parseInput(cardInputSchema, card, 'Invalid knowledge card.');
  const payload = JSON.stringify({ schemaVersion: 1, ...content });
  await tx.execute(
    `INSERT INTO knowledge_cards (project_id, id, parent_id, revision, payload_json)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (project_id, id) DO UPDATE SET
       parent_id = excluded.parent_id,
       revision = excluded.revision,
       payload_json = excluded.payload_json
     WHERE project_id = $6 AND id = $7`,
    [projectId, id, parentId, revision, payload, projectId, id],
  );
}

export async function writeKnowledgeConnection(
  tx: SqlDriver,
  projectId: string,
  connection: KnowledgeConnection,
): Promise<void> {
  const { id, fromId, toId, revision, ...content } = parseInput(
    connectionInputSchema,
    connection,
    'Invalid knowledge connection.',
  );
  const payload = JSON.stringify({ schemaVersion: 1, ...content });
  await tx.execute(
    `INSERT INTO knowledge_connections (project_id, id, from_id, to_id, revision, payload_json)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (project_id, id) DO UPDATE SET
       from_id = excluded.from_id,
       to_id = excluded.to_id,
       revision = excluded.revision,
       payload_json = excluded.payload_json
     WHERE project_id = $7 AND id = $8`,
    [projectId, id, fromId, toId, revision, payload, projectId, id],
  );
}

export async function writeKnowledgeNote(tx: SqlDriver, projectId: string, note: KnowledgeNote): Promise<void> {
  const parsed = parseInput(noteInputSchema, note, 'Invalid knowledge note.');
  if (parsed.scope.kind === 'card') {
    const owners = await tx.select<{ id: string }>(
      'SELECT id FROM knowledge_cards WHERE project_id = $1 AND id = $2',
      [projectId, parsed.scope.cardId],
    );
    if (!owners[0]) throw new KnowledgeScopeError();
  }
  const { scope, revision, ...content } = parsed;
  const payload = JSON.stringify({ schemaVersion: 1, ...content });
  const key = scopeKey(scope);
  await tx.execute(
    `INSERT INTO knowledge_notes (project_id, scope_key, publication_revision, payload_json)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (project_id, scope_key) DO UPDATE SET
       publication_revision = excluded.publication_revision,
       payload_json = excluded.payload_json
     WHERE project_id = $5 AND scope_key = $6`,
    [projectId, key, revision, payload, projectId, key],
  );
}

export async function writeKnowledgeGraphState(
  tx: SqlDriver,
  projectId: string,
  state: KnowledgeGraphState,
): Promise<void> {
  const parsed = parseInput(graphStateInputSchema, state, 'Invalid knowledge graph state.');
  await tx.execute(
    `INSERT INTO knowledge_state (project_id, state_key, revision, payload_json)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (project_id, state_key) DO UPDATE SET
       revision = excluded.revision,
       payload_json = excluded.payload_json
     WHERE project_id = $5 AND state_key = $6`,
    [projectId, GRAPH_STATE_KEY, parsed.revision, JSON.stringify({ schemaVersion: 1 }), projectId, GRAPH_STATE_KEY],
  );
}

export async function writeKnowledgeStreamCheckpoint(
  tx: SqlDriver,
  projectId: string,
  streamKey: string,
  checkpoint: KnowledgeStreamCheckpoint,
): Promise<void> {
  const key = streamStateKey(streamKey);
  const { revision, ...content } = parseInput(
    streamCheckpointInputSchema,
    checkpoint,
    'Invalid knowledge stream checkpoint.',
  );
  await tx.execute(
    `INSERT INTO knowledge_state (project_id, state_key, revision, payload_json)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (project_id, state_key) DO UPDATE SET
       revision = excluded.revision,
       payload_json = excluded.payload_json
     WHERE project_id = $5 AND state_key = $6`,
    [projectId, key, revision, JSON.stringify({ schemaVersion: 1, ...content }), projectId, key],
  );
}

/**
 * Write one persisted material scope in one project.
 * The state material ID must match the key material ID.
 * Duplicate saved selections are rejected. The row
 * revision is the policy revision.
 */
export async function writeKnowledgeMaterialScopeState(
  tx: SqlDriver,
  projectId: string,
  materialId: string,
  state: KnowledgeMaterialScopeState,
): Promise<void> {
  const parsed = parseInput(materialScopeInputSchema, state, 'Invalid knowledge material scope state.');
  if (parsed.materialId !== materialId) throw new Error('Knowledge material scope state material ID mismatch.');
  const seen = new Set<string>();
  for (const selection of parsed.selections) {
    const key = materialSelectionKey(selection);
    if (seen.has(key)) throw new Error('Knowledge material scope has a duplicate selection.');
    seen.add(key);
  }
  const { materialId: _materialId, policyRevision, ...content } = parsed;
  const key = materialScopeStateKey(materialId);
  await tx.execute(
    `INSERT INTO knowledge_state (project_id, state_key, revision, payload_json)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (project_id, state_key) DO UPDATE SET
       revision = excluded.revision,
       payload_json = excluded.payload_json
     WHERE project_id = $5 AND state_key = $6`,
    [projectId, key, policyRevision, JSON.stringify({ schemaVersion: 1, ...content }), projectId, key],
  );
}

/**
 * Evidence lineage for one generated Knowledge object.
 *
 * refs names every source ref that the model could use
 * for the object, including material passages that the
 * draft did not cite. policyRevisions names the stored
 * material policy revision for each material at
 * generation time. The row revision advances on every
 * write. A missing row means a legacy object generated
 * before lineage was recorded.
 */
export type KnowledgeEvidenceEntry = Readonly<{
  refs: readonly KnowledgeSourceRef[];
  policyRevisions: Readonly<Record<string, number>>;
}>;

export type KnowledgeSummaryEvidence = KnowledgeEvidenceEntry & Readonly<{ revision: number }>;

export type KnowledgeNoteEvidence = Readonly<{
  revision: number;
  sections: Readonly<Record<string, KnowledgeEvidenceEntry>>;
}>;

function summaryEvidenceStateKey(cardId: string): string {
  if (cardId.length === 0) throw new Error('Card ID must not be empty.');
  return `${SUMMARY_EVIDENCE_STATE_PREFIX}${cardId}`;
}

function noteEvidenceStateKey(scope: KnowledgeScope): string {
  return `${NOTE_EVIDENCE_STATE_PREFIX}${scopeKey(scope)}`;
}

function assertEvidenceRefsUnique(entry: KnowledgeEvidenceEntry, message: string): void {
  const seen = new Set<string>();
  for (const ref of entry.refs) {
    const key = knowledgeSourceRefKey(ref);
    if (seen.has(key)) throw new Error(message);
    seen.add(key);
  }
}

async function nextEvidenceRevision(tx: SqlDriver, projectId: string, key: string): Promise<number> {
  const rows = await tx.select<StateRow>(
    'SELECT revision, payload_json FROM knowledge_state WHERE project_id = $1 AND state_key = $2',
    [projectId, key],
  );
  const row = rows[0];
  return row ? requireColumnRevision(row.revision, 1) + 1 : 1;
}

async function upsertEvidenceState(
  tx: SqlDriver,
  projectId: string,
  key: string,
  payload: string,
): Promise<void> {
  const nextRevision = await nextEvidenceRevision(tx, projectId, key);
  await tx.execute(
    `INSERT INTO knowledge_state (project_id, state_key, revision, payload_json)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (project_id, state_key) DO UPDATE SET
       revision = excluded.revision,
       payload_json = excluded.payload_json
     WHERE project_id = $5 AND state_key = $6`,
    [projectId, key, nextRevision, payload, projectId, key],
  );
}

export async function getKnowledgeSummaryEvidence(
  db: SqlDriver,
  projectId: string,
  cardId: string,
): Promise<KnowledgeSummaryEvidence | null> {
  const rows = await db.select<StateRow>(
    'SELECT revision, payload_json FROM knowledge_state WHERE project_id = $1 AND state_key = $2',
    [projectId, summaryEvidenceStateKey(cardId)],
  );
  const row = rows[0];
  if (!row) return null;
  const { schemaVersion: _schemaVersion, ...content } = parsePayload(row.payload_json, summaryEvidencePayloadSchema);
  return { revision: requireColumnRevision(row.revision, 1), ...content };
}

export async function writeKnowledgeSummaryEvidence(
  tx: SqlDriver,
  projectId: string,
  cardId: string,
  evidence: KnowledgeEvidenceEntry,
): Promise<void> {
  const parsed = parseInput(evidenceEntrySchema, evidence, 'Invalid knowledge summary evidence.');
  assertEvidenceRefsUnique(parsed, 'Knowledge summary evidence has a duplicate ref.');
  await upsertEvidenceState(tx, projectId, summaryEvidenceStateKey(cardId), JSON.stringify({ schemaVersion: 1, ...parsed }));
}

export async function deleteKnowledgeSummaryEvidence(
  tx: SqlDriver,
  projectId: string,
  cardId: string,
): Promise<void> {
  await tx.execute(
    'DELETE FROM knowledge_state WHERE project_id = $1 AND state_key = $2',
    [projectId, summaryEvidenceStateKey(cardId)],
  );
}

export async function getKnowledgeNoteEvidence(
  db: SqlDriver,
  projectId: string,
  scope: KnowledgeScope,
): Promise<KnowledgeNoteEvidence | null> {
  const rows = await db.select<StateRow>(
    'SELECT revision, payload_json FROM knowledge_state WHERE project_id = $1 AND state_key = $2',
    [projectId, noteEvidenceStateKey(scope)],
  );
  const row = rows[0];
  if (!row) return null;
  const { schemaVersion: _schemaVersion, ...content } = parsePayload(row.payload_json, noteEvidencePayloadSchema);
  return { revision: requireColumnRevision(row.revision, 1), ...content };
}

export async function writeKnowledgeNoteEvidence(
  tx: SqlDriver,
  projectId: string,
  scope: KnowledgeScope,
  evidence: Readonly<{ sections: Readonly<Record<string, KnowledgeEvidenceEntry>> }>,
): Promise<void> {
  const parsed = parseInput(noteEvidenceContentSchema, evidence, 'Invalid knowledge note evidence.');
  for (const entry of Object.values(parsed.sections)) {
    assertEvidenceRefsUnique(entry, 'Knowledge note evidence has a duplicate ref.');
  }
  await upsertEvidenceState(tx, projectId, noteEvidenceStateKey(scope), JSON.stringify({ schemaVersion: 1, ...parsed }));
}

export async function deleteKnowledgeNoteEvidence(
  tx: SqlDriver,
  projectId: string,
  scope: KnowledgeScope,
): Promise<void> {
  await tx.execute(
    'DELETE FROM knowledge_state WHERE project_id = $1 AND state_key = $2',
    [projectId, noteEvidenceStateKey(scope)],
  );
}

const GRAPH_EVIDENCE_PREFIX = 'graph-evidence/';

function graphEvidenceKey(kind: 'card' | 'connection', id: string): string {
  return `${GRAPH_EVIDENCE_PREFIX}${kind}/${id}`;
}

export async function listKnowledgeGraphEvidence(db: SqlDriver, projectId: string): Promise<ReadonlyMap<string, KnowledgeEvidenceEntry>> {
  const rows = await db.select<StateRow & { state_key: string }>(
    'SELECT revision, state_key, payload_json FROM knowledge_state WHERE project_id = $1 AND state_key LIKE $2',
    [projectId, GRAPH_EVIDENCE_PREFIX + '%'],
  );
  return new Map(rows.map((row) => {
    const { schemaVersion: _schemaVersion, ...entry } = parsePayload(row.payload_json, summaryEvidencePayloadSchema);
    return [row.state_key.slice(GRAPH_EVIDENCE_PREFIX.length), entry];
  }));
}

export async function deleteKnowledgeGraphEvidence(
  tx: SqlDriver,
  projectId: string,
  kind: 'card' | 'connection',
  id: string,
): Promise<void> {
  await tx.execute('DELETE FROM knowledge_state WHERE project_id = $1 AND state_key = $2', [projectId, graphEvidenceKey(kind, id)]);
}

async function writeKnowledgeGraphEvidence(
  tx: SqlDriver,
  projectId: string,
  kind: 'card' | 'connection',
  id: string,
  evidence: KnowledgeEvidenceEntry,
): Promise<void> {
  const parsed = parseInput(evidenceEntrySchema, evidence, 'Invalid Knowledge graph evidence.');
  await upsertEvidenceState(tx, projectId, graphEvidenceKey(kind, id), JSON.stringify({ schemaVersion: 1, ...parsed }));
}

/**
 * Input for one atomic knowledge batch commit.
 *
 * The domain layer validates cards and connections before the
 * commit. Cards must be in parent-first order: a card appears
 * before every changed card that names it as parent. Duplicate
 * card or connection IDs are not allowed. A missing graph or
 * stream row counts as revision 0.
 */
export type KnowledgeBatchCommitInput = Readonly<{
  projectId: string;
  streamKey: string;
  expectedGraphRevision: number;
  expectedStreamRevision: number;
  nextSourceVersions: Readonly<Record<string, string>>;
  changedCards: readonly KnowledgeCard[];
  changedConnections: readonly KnowledgeConnection[];
  retiredConnectionIds?: readonly string[] | undefined;
  evidence?: KnowledgeEvidenceEntry;
}>;

/** Result of a source recheck. Use only local SQLite scope and versions. */
export type KnowledgeSourceCheck = Readonly<{ status: 'current' }> | Readonly<{ status: 'changed' }>;

/**
 * Recheck sources on the transaction driver. The function must
 * use only local SQLite scope and versions. It must not perform
 * network or model I/O.
 */
export type KnowledgeSourceChecker = (tx: SqlDriver) => Promise<KnowledgeSourceCheck> | KnowledgeSourceCheck;

export type KnowledgeBatchCommitResult =
  | Readonly<{ status: 'committed'; graphRevision: number; streamRevision: number }>
  | Readonly<{
      status: 'conflict';
      reason: 'graph-revision' | 'stream-revision' | 'sources-changed';
      graphRevision: number;
      streamRevision: number;
    }>
  | Readonly<{
      status: 'source-unavailable';
      reason: 'project-missing';
      graphRevision: number;
      streamRevision: number;
    }>;

function requireBatchRevision(value: unknown, message: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error(message);
  return value;
}

function validateBatchOrder(input: KnowledgeBatchCommitInput): void {
  const cardIndex = new Map<string, number>();
  input.changedCards.forEach((changedCard, index) => {
    if (cardIndex.has(changedCard.id)) throw new Error('Knowledge batch has a duplicate card ID.');
    cardIndex.set(changedCard.id, index);
  });
  input.changedCards.forEach((changedCard, index) => {
    const parentIndex = changedCard.parentId === null ? undefined : cardIndex.get(changedCard.parentId);
    if (parentIndex !== undefined && parentIndex >= index) {
      throw new Error('Knowledge batch cards must be in parent-first order.');
    }
  });
  const connectionIds = new Set<string>();
  for (const changedConnection of input.changedConnections) {
    if (connectionIds.has(changedConnection.id)) throw new Error('Knowledge batch has a duplicate connection ID.');
    connectionIds.add(changedConnection.id);
  }
  for (const id of input.retiredConnectionIds ?? []) {
    if (!id || connectionIds.has(id)) throw new Error('Knowledge batch has an invalid retired connection ID.');
    connectionIds.add(id);
  }
}

function withoutSummary(changedCard: KnowledgeCard): Omit<KnowledgeCard, 'summary'> {
  const { summary: _summary, ...rest } = changedCard;
  return rest;
}

/**
 * Compare one validated batch with stored revisions and save it
 * in one transaction. The transaction covers the project and
 * revision checks, the source recheck, all writes, and the
 * stream checkpoint. A write failure throws and rolls back.
 *
 * Cards are written before connections. For each changed card
 * the stored summary is re-read in the transaction and carried
 * forward. A summary supplied by the batch is not written. The
 * graph revision advances only when a card or connection
 * changes. The stream revision always advances on success.
 */
export async function commitKnowledgeBatch(
  db: SqlDriver,
  input: KnowledgeBatchCommitInput,
  checkSources: KnowledgeSourceChecker,
): Promise<KnowledgeBatchCommitResult> {
  if (typeof input.projectId !== 'string' || input.projectId.length === 0) {
    throw new Error('Project ID must not be empty.');
  }
  if (typeof input.streamKey !== 'string' || input.streamKey.length === 0) {
    throw new Error('Stream key must not be empty.');
  }
  const expectedGraphRevision = requireBatchRevision(input.expectedGraphRevision, 'Invalid expected graph revision.');
  const expectedStreamRevision = requireBatchRevision(input.expectedStreamRevision, 'Invalid expected stream revision.');
  validateBatchOrder(input);

  return db.transaction(async (tx) => {
    const projects = await tx.select<{ id: string }>('SELECT id FROM projects WHERE id = $1', [input.projectId]);
    if (!projects[0]) {
      return {
        status: 'source-unavailable' as const,
        reason: 'project-missing' as const,
        graphRevision: 0,
        streamRevision: 0,
      };
    }

    const graph = await getKnowledgeGraphState(tx, input.projectId);
    const stream = await getKnowledgeStreamCheckpoint(tx, input.projectId, input.streamKey);
    if (graph.revision !== expectedGraphRevision) {
      return {
        status: 'conflict' as const,
        reason: 'graph-revision' as const,
        graphRevision: graph.revision,
        streamRevision: stream.revision,
      };
    }
    if (stream.revision !== expectedStreamRevision) {
      return {
        status: 'conflict' as const,
        reason: 'stream-revision' as const,
        graphRevision: graph.revision,
        streamRevision: stream.revision,
      };
    }

    const sourceCheck = await checkSources(tx);
    if (sourceCheck.status !== 'current' && sourceCheck.status !== 'changed') {
      throw new Error('Invalid source check result.');
    }
    if (sourceCheck.status === 'changed') {
      return {
        status: 'conflict' as const,
        reason: 'sources-changed' as const,
        graphRevision: graph.revision,
        streamRevision: stream.revision,
      };
    }

    for (const changedCard of input.changedCards) {
      const stored = await getKnowledgeCard(tx, input.projectId, changedCard.id);
      if (stored?.summary) {
        await writeKnowledgeCard(tx, input.projectId, { ...withoutSummary(changedCard), summary: stored.summary });
      } else {
        await writeKnowledgeCard(tx, input.projectId, withoutSummary(changedCard));
      }
    }
    for (const id of input.retiredConnectionIds ?? []) {
      await deleteKnowledgeConnection(tx, input.projectId, id);
      await deleteKnowledgeGraphEvidence(tx, input.projectId, 'connection', id);
    }
    for (const changedConnection of input.changedConnections) {
      await writeKnowledgeConnection(tx, input.projectId, changedConnection);
    }

    if (input.evidence && input.evidence.refs.length > 0) {
      for (const card of input.changedCards) {
        await writeKnowledgeGraphEvidence(tx, input.projectId, 'card', card.id, input.evidence);
      }
      for (const connection of input.changedConnections) {
        await writeKnowledgeGraphEvidence(tx, input.projectId, 'connection', connection.id, input.evidence);
      }
    }

    const hasChanges = input.changedCards.length > 0 || input.changedConnections.length > 0 || Boolean(input.retiredConnectionIds?.length);
    const graphRevision = hasChanges ? graph.revision + 1 : graph.revision;
    if (hasChanges) {
      await writeKnowledgeGraphState(tx, input.projectId, { revision: graphRevision });
    }

    const streamRevision = stream.revision + 1;
    await writeKnowledgeStreamCheckpoint(tx, input.projectId, input.streamKey, {
      revision: streamRevision,
      sourceVersions: input.nextSourceVersions,
    });

    return { status: 'committed' as const, graphRevision, streamRevision };
  });
}
