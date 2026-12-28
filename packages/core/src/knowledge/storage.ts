import { z } from 'zod';
import type { SqlDriver } from '../db/sqlDriver';
import type {
  KnowledgeCard,
  KnowledgeConnection,
  KnowledgeDiscussion,
  KnowledgeNote,
  KnowledgeScope,
  KnowledgeSection,
  KnowledgeSourceRef,
  KnowledgeSummary,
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

const cardPayloadSchema = z
  .object({
    schemaVersion: z.literal(1),
    title: text,
    description: text,
    aliases: z.array(text),
    discussions: z.array(discussionSchema),
    summary: summarySchema.optional(),
  })
  .strict();

const connectionPayloadSchema = z
  .object({
    schemaVersion: z.literal(1),
    directed: z.boolean(),
    label: text,
    explanation: text,
    origin: z.enum(['discussion', 'material', 'inference']),
    fromSources: z.array(sourceRefSchema),
    toSources: z.array(sourceRefSchema),
  })
  .strict();

const sectionSchema = z
  .object({
    id: nonEmpty,
    title: text,
    markdown: text,
    cards: z.record(nonEmpty, revision),
    connections: z.record(nonEmpty, revision),
    citations: z.record(nonEmpty, sourceRefSchema),
  })
  .strict();

const generatedAtSchema = z
  .string()
  .min(1)
  .refine((value) => !Number.isNaN(Date.parse(value)));

const notePayloadSchema = z
  .object({
    schemaVersion: z.literal(1),
    sections: z.array(sectionSchema),
    generatedAt: generatedAtSchema,
  })
  .strict();

const graphStatePayloadSchema = z.object({ schemaVersion: z.literal(1) }).strict();

const streamCheckpointPayloadSchema = z
  .object({
    schemaVersion: z.literal(1),
    sourceVersions: z.record(nonEmpty, nonEmpty),
  })
  .strict();

const scopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('project') }).strict(),
  z.object({ kind: z.literal('card'), cardId: nonEmpty }).strict(),
]);

const cardSchema = z
  .object({
    id: nonEmpty,
    parentId: nonEmpty.nullable(),
    title: text,
    description: text,
    aliases: z.array(text),
    discussions: z.array(discussionSchema),
    revision,
    summary: summarySchema.optional(),
  })
  .strict();

const connectionSchema = z
  .object({
    id: nonEmpty,
    fromId: nonEmpty,
    toId: nonEmpty,
    directed: z.boolean(),
    label: text,
    explanation: text,
    origin: z.enum(['discussion', 'material', 'inference']),
    fromSources: z.array(sourceRefSchema),
    toSources: z.array(sourceRefSchema),
    revision,
  })
  .strict();

const noteSchema = z
  .object({
    scope: scopeSchema,
    sections: z.array(sectionSchema),
    revision,
    generatedAt: generatedAtSchema,
  })
  .strict();

const graphStateSchema = z.object({ revision: stateRevision }).strict();

const streamCheckpointSchema = z
  .object({ revision: stateRevision, sourceVersions: z.record(nonEmpty, nonEmpty) })
  .strict();

type NotePayload = z.infer<typeof notePayloadSchema>;
type SectionInput = z.infer<typeof sectionSchema>;
type SourceRefInput = z.infer<typeof sourceRefSchema>;

function corrupt(): never {
  throw new KnowledgeCorruptDataError();
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function parsePayload<T>(raw: unknown, schema: z.ZodType<T>): T {
  try {
    if (typeof raw !== 'string') corrupt();
    return schema.parse(JSON.parse(raw as string));
  } catch {
    corrupt();
  }
}

function parseInput<T>(schema: z.ZodType<T>, value: unknown, message: string): T {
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

function encodeSourceRef(source: SourceRefInput): SourceRefInput {
  if (source.kind === 'message') {
    return {
      kind: 'message',
      chatId: source.chatId,
      threadId: source.threadId,
      messageId: source.messageId,
      version: source.version,
      ...(source.span ? { span: { start: source.span.start, end: source.span.end } } : {}),
    };
  }
  return {
    kind: 'passage',
    materialId: source.materialId,
    version: source.version,
    page: source.page,
    span: { start: source.span.start, end: source.span.end },
  };
}

function decodeSourceRef(source: SourceRefInput): KnowledgeSourceRef {
  if (source.kind === 'message') {
    return {
      kind: 'message',
      chatId: source.chatId,
      threadId: source.threadId,
      messageId: source.messageId,
      version: source.version,
      ...(source.span ? { span: { start: source.span.start, end: source.span.end } } : {}),
    };
  }
  return {
    kind: 'passage',
    materialId: source.materialId,
    version: source.version,
    page: source.page,
    span: { start: source.span.start, end: source.span.end },
  };
}

function encodeDiscussion(discussion: z.infer<typeof discussionSchema>): z.infer<typeof discussionSchema> {
  return {
    summary: discussion.summary,
    sources: discussion.sources.map(encodeSourceRef),
  };
}

function decodeDiscussion(discussion: z.infer<typeof discussionSchema>): KnowledgeDiscussion {
  return {
    summary: discussion.summary,
    sources: discussion.sources.map(decodeSourceRef),
  };
}

function encodeSummary(summary: z.infer<typeof summarySchema>): z.infer<typeof summarySchema> {
  return {
    markdown: summary.markdown,
    openQuestions: [...summary.openQuestions],
    generatedFromRevision: summary.generatedFromRevision,
    sources: summary.sources.map(encodeSourceRef),
  };
}

function decodeSummary(summary: z.infer<typeof summarySchema>): KnowledgeSummary {
  return {
    markdown: summary.markdown,
    openQuestions: [...summary.openQuestions],
    generatedFromRevision: summary.generatedFromRevision,
    sources: summary.sources.map(decodeSourceRef),
  };
}

function encodeSection(section: SectionInput): SectionInput {
  const citations: Record<string, SourceRefInput> = {};
  for (const [key, citation] of Object.entries(section.citations)) citations[key] = encodeSourceRef(citation);
  return {
    id: section.id,
    title: section.title,
    markdown: section.markdown,
    cards: { ...section.cards },
    connections: { ...section.connections },
    citations,
  };
}

function decodeSection(section: SectionInput): KnowledgeSection {
  const citations: Record<string, KnowledgeSourceRef> = {};
  for (const [key, citation] of Object.entries(section.citations)) citations[key] = decodeSourceRef(citation);
  return {
    id: section.id,
    title: section.title,
    markdown: section.markdown,
    cards: { ...section.cards },
    connections: { ...section.connections },
    citations,
  };
}

function decodeCardRow(row: {
  id: unknown;
  parent_id: unknown;
  revision: unknown;
  payload_json: unknown;
}): KnowledgeCard {
  const payload = parsePayload(row.payload_json, cardPayloadSchema);
  return deepFreeze({
    id: requireId(row.id),
    parentId: requireParentId(row.parent_id),
    title: payload.title,
    description: payload.description,
    aliases: [...payload.aliases],
    discussions: payload.discussions.map(decodeDiscussion),
    revision: requireColumnRevision(row.revision, 1),
    ...(payload.summary ? { summary: decodeSummary(payload.summary) } : {}),
  });
}

function decodeConnectionRow(row: {
  id: unknown;
  from_id: unknown;
  to_id: unknown;
  revision: unknown;
  payload_json: unknown;
}): KnowledgeConnection {
  const payload = parsePayload(row.payload_json, connectionPayloadSchema);
  return deepFreeze({
    id: requireId(row.id),
    fromId: requireId(row.from_id),
    toId: requireId(row.to_id),
    directed: payload.directed,
    label: payload.label,
    explanation: payload.explanation,
    origin: payload.origin,
    fromSources: payload.fromSources.map(decodeSourceRef),
    toSources: payload.toSources.map(decodeSourceRef),
    revision: requireColumnRevision(row.revision, 1),
  });
}

function decodeNoteRow(
  row: { scope_key: unknown; publication_revision: unknown; payload_json: unknown },
  scope: KnowledgeScope,
): KnowledgeNote {
  // The scope key is authoritative. It must match the requested scope.
  if (row.scope_key !== scopeKey(scope)) corrupt();
  const payload: NotePayload = parsePayload(row.payload_json, notePayloadSchema);
  return deepFreeze({
    scope: scope.kind === 'project' ? { kind: 'project' as const } : { kind: 'card' as const, cardId: scope.cardId },
    sections: payload.sections.map(decodeSection),
    revision: requireColumnRevision(row.publication_revision, 1),
    generatedAt: payload.generatedAt,
  });
}

export async function getKnowledgeCard(db: SqlDriver, projectId: string, id: string): Promise<KnowledgeCard | null> {
  const rows = await db.select<{
    id: unknown;
    parent_id: unknown;
    revision: unknown;
    payload_json: unknown;
  }>('SELECT id, parent_id, revision, payload_json FROM knowledge_cards WHERE project_id = $1 AND id = $2', [
    projectId,
    id,
  ]);
  const row = rows[0];
  return row ? decodeCardRow(row) : null;
}

export async function getKnowledgeConnection(
  db: SqlDriver,
  projectId: string,
  id: string,
): Promise<KnowledgeConnection | null> {
  const rows = await db.select<{
    id: unknown;
    from_id: unknown;
    to_id: unknown;
    revision: unknown;
    payload_json: unknown;
  }>(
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
  const rows = await db.select<{ scope_key: unknown; publication_revision: unknown; payload_json: unknown }>(
    'SELECT scope_key, publication_revision, payload_json FROM knowledge_notes WHERE project_id = $1 AND scope_key = $2',
    [projectId, scopeKey(scope)],
  );
  const row = rows[0];
  return row ? decodeNoteRow(row, scope) : null;
}

export async function listKnowledgeCards(db: SqlDriver, projectId: string): Promise<readonly KnowledgeCard[]> {
  const rows = await db.select<{
    id: unknown;
    parent_id: unknown;
    revision: unknown;
    payload_json: unknown;
  }>('SELECT id, parent_id, revision, payload_json FROM knowledge_cards WHERE project_id = $1 ORDER BY id ASC', [
    projectId,
  ]);
  return deepFreeze(rows.map(decodeCardRow));
}

export async function listKnowledgeConnections(
  db: SqlDriver,
  projectId: string,
): Promise<readonly KnowledgeConnection[]> {
  const rows = await db.select<{
    id: unknown;
    from_id: unknown;
    to_id: unknown;
    revision: unknown;
    payload_json: unknown;
  }>(
    'SELECT id, from_id, to_id, revision, payload_json FROM knowledge_connections WHERE project_id = $1 ORDER BY id ASC',
    [projectId],
  );
  return deepFreeze(rows.map(decodeConnectionRow));
}

export async function getKnowledgeGraphState(db: SqlDriver, projectId: string): Promise<KnowledgeGraphState> {
  const rows = await db.select<{ revision: unknown; payload_json: unknown }>(
    'SELECT revision, payload_json FROM knowledge_state WHERE project_id = $1 AND state_key = $2',
    [projectId, GRAPH_STATE_KEY],
  );
  const row = rows[0];
  if (!row) return deepFreeze({ revision: 0 });
  parsePayload(row.payload_json, graphStatePayloadSchema);
  return deepFreeze({ revision: requireColumnRevision(row.revision, 0) });
}

export async function getKnowledgeStreamCheckpoint(
  db: SqlDriver,
  projectId: string,
  streamKey: string,
): Promise<KnowledgeStreamCheckpoint> {
  const rows = await db.select<{ revision: unknown; payload_json: unknown }>(
    'SELECT revision, payload_json FROM knowledge_state WHERE project_id = $1 AND state_key = $2',
    [projectId, streamStateKey(streamKey)],
  );
  const row = rows[0];
  if (!row) return deepFreeze({ revision: 0, sourceVersions: {} as Record<string, string> });
  const payload = parsePayload(row.payload_json, streamCheckpointPayloadSchema);
  return deepFreeze({
    revision: requireColumnRevision(row.revision, 0),
    sourceVersions: { ...payload.sourceVersions },
  });
}

export async function writeKnowledgeCard(tx: SqlDriver, projectId: string, card: KnowledgeCard): Promise<void> {
  const parsed = parseInput(cardSchema, card, 'Invalid knowledge card.');
  const payload = JSON.stringify({
    schemaVersion: 1 as const,
    title: parsed.title,
    description: parsed.description,
    aliases: [...parsed.aliases],
    discussions: parsed.discussions.map(encodeDiscussion),
    ...(parsed.summary ? { summary: encodeSummary(parsed.summary) } : {}),
  });
  await tx.execute(
    `INSERT INTO knowledge_cards (project_id, id, parent_id, revision, payload_json)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (project_id, id) DO UPDATE SET
       parent_id = excluded.parent_id,
       revision = excluded.revision,
       payload_json = excluded.payload_json
     WHERE project_id = $6 AND id = $7`,
    [projectId, parsed.id, parsed.parentId, parsed.revision, payload, projectId, parsed.id],
  );
}

export async function writeKnowledgeConnection(
  tx: SqlDriver,
  projectId: string,
  connection: KnowledgeConnection,
): Promise<void> {
  const parsed = parseInput(connectionSchema, connection, 'Invalid knowledge connection.');
  const payload = JSON.stringify({
    schemaVersion: 1 as const,
    directed: parsed.directed,
    label: parsed.label,
    explanation: parsed.explanation,
    origin: parsed.origin,
    fromSources: parsed.fromSources.map(encodeSourceRef),
    toSources: parsed.toSources.map(encodeSourceRef),
  });
  await tx.execute(
    `INSERT INTO knowledge_connections (project_id, id, from_id, to_id, revision, payload_json)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (project_id, id) DO UPDATE SET
       from_id = excluded.from_id,
       to_id = excluded.to_id,
       revision = excluded.revision,
       payload_json = excluded.payload_json
     WHERE project_id = $7 AND id = $8`,
    [projectId, parsed.id, parsed.fromId, parsed.toId, parsed.revision, payload, projectId, parsed.id],
  );
}

export async function writeKnowledgeNote(tx: SqlDriver, projectId: string, note: KnowledgeNote): Promise<void> {
  const parsed = parseInput(noteSchema, note, 'Invalid knowledge note.');
  if (parsed.scope.kind === 'card') {
    const owners = await tx.select<{ id: string }>(
      'SELECT id FROM knowledge_cards WHERE project_id = $1 AND id = $2',
      [projectId, parsed.scope.cardId],
    );
    if (!owners[0]) throw new KnowledgeScopeError();
  }
  const payload = JSON.stringify({
    schemaVersion: 1 as const,
    sections: parsed.sections.map(encodeSection),
    generatedAt: parsed.generatedAt,
  });
  const key = scopeKey(parsed.scope);
  await tx.execute(
    `INSERT INTO knowledge_notes (project_id, scope_key, publication_revision, payload_json)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (project_id, scope_key) DO UPDATE SET
       publication_revision = excluded.publication_revision,
       payload_json = excluded.payload_json
     WHERE project_id = $5 AND scope_key = $6`,
    [projectId, key, parsed.revision, payload, projectId, key],
  );
}

export async function writeKnowledgeGraphState(
  tx: SqlDriver,
  projectId: string,
  state: KnowledgeGraphState,
): Promise<void> {
  const parsed = parseInput(graphStateSchema, state, 'Invalid knowledge graph state.');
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
  const parsed = parseInput(streamCheckpointSchema, checkpoint, 'Invalid knowledge stream checkpoint.');
  await tx.execute(
    `INSERT INTO knowledge_state (project_id, state_key, revision, payload_json)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (project_id, state_key) DO UPDATE SET
       revision = excluded.revision,
       payload_json = excluded.payload_json
     WHERE project_id = $5 AND state_key = $6`,
    [
      projectId,
      key,
      parsed.revision,
      JSON.stringify({ schemaVersion: 1, sourceVersions: { ...parsed.sourceVersions } }),
      projectId,
      key,
    ],
  );
}
