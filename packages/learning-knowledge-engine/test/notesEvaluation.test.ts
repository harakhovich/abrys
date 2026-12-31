import { expect, test } from 'bun:test';
import { estimateTokens, readSourceBasedProjectNotes, refreshSourceBasedProjectNotes, type KnowledgeModelCompletion } from '@abrys/core';
import { notesEvaluationDatasets } from '../evaluation/notesDatasets';
import { seedNotesEvaluation } from '../evaluation/runNotesEvaluation';
import { generateNotes } from '../src/generateNotes';

type Payload = {
  mode: 'plan' | 'section';
  sources: { text: string; handle: string; streamKey: string }[];
  item?: { key: string; title: string };
  document: { outline: { key: string; title: string }[] };
};

for (const dataset of notesEvaluationDatasets) {
  test(`publishes source-only Notes for ${dataset.id} with and without a graph`, async () => {
    for (const withGraph of [false, true]) {
      const { db, projectId } = await seedNotesEvaluation(dataset, { withGraph });
      const requests: string[] = [];
      const complete: KnowledgeModelCompletion = async ({ input, system }) => {
        const payload: Payload = JSON.parse(input);
        requests.push(payload.mode);
        expect(estimateTokens(system + '\n' + input)).toBeLessThanOrEqual(8000);
        expect(input).not.toContain('graphOverview');
        if (payload.mode === 'plan') {
          const grouped = new Map(payload.sources.map(({ handle, streamKey }) => [streamKey, handle]));
          return JSON.stringify({
            items: [...grouped].map(([key, handle]) => ({ key, title: `Topic ${key}`, sourceHandles: [handle] })),
          });
        }
        const citation = payload.sources[0];
        if (!citation || !payload.item) throw new Error('Expected evidence and a planned section.');
        expect(payload.document.outline.length).toBeGreaterThan(1);
        return JSON.stringify({ section: {
          key: payload.item.key, title: payload.item.title,
          markdown: 'Verified evidence [Source](#knowledge-source-evidence).',
          citations: { evidence: { handle: citation.handle } },
        } });
      };
      const result = await refreshSourceBasedProjectNotes({
        db, projectId, engine: generateNotes, complete,
        budgets: { inputTokens: 8000, outputTokens: 1024, maxReadCalls: 9, maxReadTextChars: 16000 },
      });
      if (result.status !== 'refreshed') throw new Error(result.error.message);
      expect(requests[0]).toBe('plan');
      expect(requests.filter((mode) => mode === 'section')).toHaveLength(result.note.sections.length);
      expect((await readSourceBasedProjectNotes(db, projectId)).status).toBe('fresh');
    }
  });
}
