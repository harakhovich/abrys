import { z } from 'zod';
import type { SqlDriver } from '../db/sqlDriver';
import type { KnowledgeCard, KnowledgeConnection, KnowledgeNote, KnowledgeScope } from './types';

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
