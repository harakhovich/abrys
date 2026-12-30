import { expect, test } from 'bun:test';
import { estimateTokens, getKnowledgeNotes, refreshKnowledgeNotes, type KnowledgeModelCompletion } from '@abrys/core';
import { notesEvaluationDatasets } from '../evaluation/notesDatasets';
import { seedNotesEvaluation } from '../evaluation/runNotesEvaluation';
import { generateNotes } from '../src/generateNotes';

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

function isRecord(value: Json | undefined): value is { [key: string]: Json } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function records(value: Json | undefined) {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

for (const dataset of notesEvaluationDatasets) {
  test(`publishes scoped Notes for ${dataset.id} with bounded reads and a shared outline`, async () => {
    const { db, projectId } = await seedNotesEvaluation(dataset);
    const requests: string[] = [];
    const complete: KnowledgeModelCompletion = async ({ input, system }) => {
      const payload: Json = JSON.parse(input);
      if (!isRecord(payload)) throw new Error('Expected writer payload.');
      requests.push(String(payload.mode));
      expect(estimateTokens(system + '\n' + input)).toBeLessThanOrEqual(8000);
      if (payload.mode === 'plan') {
        return JSON.stringify({
          items: records(payload.cards).map((card) => ({
            key: card.id, title: card.title, cardIds: [card.id], connectionIds: [],
          })),
        });
      }
      const evidence = records(payload.evidence);
      const citation = evidence[0];
      if (!citation || typeof citation.handle !== 'string') throw new Error('Expected original evidence.');
      const item = isRecord(payload.item) ? payload.item : null;
      const card = records(payload.cards)[0];
      if (!card || typeof card.id !== 'string') throw new Error('Expected a scoped card.');
      if (item) {
        expect(isRecord(payload.document)).toBe(true);
        if (!isRecord(payload.document)) throw new Error('Expected a shared outline.');
        expect(records(payload.document.outline).length).toBeGreaterThan(1);
      }
      const section = {
        key: item?.key ?? card.id, title: item?.title ?? card.title,
        cardIds: [card.id], connectionIds: [],
        markdown: 'Verified evidence [Source](#knowledge-source-evidence).',
        citations: { evidence: { handle: citation.handle } },
      };
      return JSON.stringify(item ? { section } : { sections: [section] });
    };
    const common = {
      db, projectId, engine: generateNotes, complete,
      budgets: { inputTokens: 8000, outputTokens: 1024, maxReadCalls: 9, maxReadTextChars: 16000 },
    };
    const project = await refreshKnowledgeNotes({ ...common, scope: { kind: 'project' } });
    expect(project.status).toBe('refreshed');
    if (project.status !== 'refreshed') throw new Error(project.error.message);
    expect(project.note.sections.length).toBe(dataset.topics.filter((topic) => !topic.excludedFromMap).length);
    expect(requests.filter((mode) => mode === 'plan')).toHaveLength(2);
    expect(requests.filter((mode) => mode === 'section')).toHaveLength(project.note.sections.length);
    const before = requests.length;
    expect((await getKnowledgeNotes(db, projectId, { kind: 'project' })).status).toBe('fresh');
    expect(requests).toHaveLength(before);
    const card = await refreshKnowledgeNotes({ ...common, scope: { kind: 'card', cardId: dataset.card } });
    expect(card.status).toBe('refreshed');
    if (card.status !== 'refreshed') throw new Error(card.error.message);
    expect(card.note.sections.flatMap((section) => Object.keys(section.cards))).toEqual([dataset.card]);
  });
}
