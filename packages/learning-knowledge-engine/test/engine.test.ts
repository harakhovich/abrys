import { expect, test } from 'bun:test';
import type { KnowledgeEngine } from '@abrys/core';
import { buildChatContext } from '../src/buildChatContext';
import { buildMap } from '../src/buildMap';
import { knowledgeEngine } from '../src/engine';
import { generateNotes } from '../src/generateNotes';
import { generateSummary } from '../src/generateSummary';
import { knowledgeEngine as knowledgeEngineFromIndex } from '../src/index';

test('knowledgeEngine assembles the four real functions', () => {
  const typed: KnowledgeEngine = knowledgeEngine;
  expect(typed.buildMap).toBe(buildMap);
  expect(typed.generateSummary).toBe(generateSummary);
  expect(typed.generateNotes).toBe(generateNotes);
  expect(typed.buildChatContext).toBe(buildChatContext);
  expect(knowledgeEngineFromIndex).toBe(knowledgeEngine);
});
