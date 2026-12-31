import type { KnowledgeEngine } from '@abrys/core';
import { buildChatContext } from './buildChatContext';
import { buildMap } from './buildMap';
import { generateNotes } from './generateNotes';

/** The Learning knowledge engine, checked against the shared contract. */
export const knowledgeEngine = {
  buildMap,
  generateNotes,
  buildChatContext,
} satisfies KnowledgeEngine;
