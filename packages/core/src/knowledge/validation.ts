import { z } from 'zod';
import type { KnowledgeError, KnowledgeGraphPatch } from './types';

/**
 * Strict shape validation for one Knowledge V1 graph patch.
 *
 * This module checks shape only. It does not resolve
 * temporary IDs, source handles, revisions, or cycles.
 * graph.ts owns those domain rules. A caller parses JSON
 * and passes the value to parseKnowledgeGraphPatch.
 * T08 reuses this function. Do not add a second parser.
 */

const MAX_PATCH_ITEMS = 32;
const MAX_SELECTIONS = 16;
const MAX_SHORT_TEXT = 160;
const MAX_PROSE = 4000;

function nonBlank(maxLength: number) {
  return z
    .string()
    .max(maxLength)
    .refine((value) => value.trim().length > 0);
}

const identifier = nonBlank(MAX_SHORT_TEXT);

const selectionSchema = z
  .object({
    handle: identifier,
    quote: nonBlank(MAX_PROSE).optional(),
  })
  .strict();

const endpointSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('existing'), id: identifier }).strict(),
  z.object({ kind: z.literal('temporary'), id: identifier }).strict(),
]);

const discussionDraftSchema = z
  .object({
    summary: nonBlank(MAX_PROSE),
    sources: z.array(selectionSchema).min(1).max(MAX_SELECTIONS),
  })
  .strict();

const createCardSchema = z
  .object({
    tempId: identifier,
    parent: endpointSchema.nullable(),
    title: nonBlank(MAX_SHORT_TEXT),
    description: nonBlank(MAX_PROSE),
    aliases: z.array(nonBlank(MAX_SHORT_TEXT)).max(MAX_PATCH_ITEMS),
    discussion: discussionDraftSchema,
  })
  .strict();

const updateCardSchema = z
  .object({
    id: identifier,
    title: nonBlank(MAX_SHORT_TEXT).optional(),
    description: nonBlank(MAX_PROSE).optional(),
    aliases: z.array(nonBlank(MAX_SHORT_TEXT)).max(MAX_PATCH_ITEMS).optional(),
    discussion: discussionDraftSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.title !== undefined ||
      value.description !== undefined ||
      value.aliases !== undefined ||
      value.discussion !== undefined,
  );

const createConnectionSchema = z
  .object({
    from: endpointSchema,
    to: endpointSchema,
    directed: z.boolean(),
    label: nonBlank(MAX_SHORT_TEXT),
    explanation: nonBlank(MAX_PROSE),
    origin: z.enum(['discussion', 'material', 'inference']),
    fromSources: z.array(selectionSchema).max(MAX_SELECTIONS),
    toSources: z.array(selectionSchema).max(MAX_SELECTIONS),
  })
  .strict();

const updateConnectionSchema = z
  .object({
    id: identifier,
    label: nonBlank(MAX_SHORT_TEXT).optional(),
    explanation: nonBlank(MAX_PROSE).optional(),
    directed: z.boolean().optional(),
    fromSources: z.array(selectionSchema).max(MAX_SELECTIONS).optional(),
    toSources: z.array(selectionSchema).max(MAX_SELECTIONS).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.label !== undefined ||
      value.explanation !== undefined ||
      value.directed !== undefined ||
      value.fromSources !== undefined ||
      value.toSources !== undefined,
  );

const knowledgeGraphPatchSchema = z
  .object({
    createCards: z.array(createCardSchema).max(MAX_PATCH_ITEMS),
    updateCards: z.array(updateCardSchema).max(MAX_PATCH_ITEMS),
    createConnections: z.array(createConnectionSchema).max(MAX_PATCH_ITEMS),
    updateConnections: z.array(updateConnectionSchema).max(MAX_PATCH_ITEMS),
    retireConnections: z.array(z.object({
      id: z.string().min(1).max(160), sources: z.array(selectionSchema).min(1).max(MAX_SELECTIONS),
    }).strict()).max(MAX_PATCH_ITEMS).optional(),
  })
  .strict();

export type KnowledgeGraphPatchParseResult =
  | Readonly<{ status: 'ok'; patch: KnowledgeGraphPatch }>
  | Readonly<{ status: 'invalid-output'; error: KnowledgeError }>;

/**
 * Parse one unknown value as a Knowledge V1 graph patch.
 *
 * Return a typed success or an invalid-output error.
 * The error never includes the raw model payload.
 * The caller parses JSON before it calls this function.
 */
export function parseKnowledgeGraphPatch(value: unknown): KnowledgeGraphPatchParseResult {
  const parsed = knowledgeGraphPatchSchema.safeParse(value);
  if (!parsed.success) {
    return {
      status: 'invalid-output',
      error: {
        code: 'invalid-output',
        message: 'Invalid knowledge graph patch.',
        retryable: true,
      },
    };
  }
  return { status: 'ok', patch: parsed.data };
}
