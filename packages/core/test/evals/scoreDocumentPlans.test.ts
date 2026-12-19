import { expect, test } from 'bun:test';
import { scoreDocumentPlans } from './scoreDocumentPlans';

test('planner evaluation separates required coverage, useful optional points, duplicates, and invalid runs', () => {
  const report = scoreDocumentPlans({
    configuration: { sourceSet: 'interviews-v1', planner: 'fixture', promptVersion: '1', judge: 'human' },
    cases: [
      { name: 'Interview', required: ['answer', 'feedback', 'followup'], runs: [
        { valid: true, criticalError: true, points: [
          { kind: 'required', id: 'answer' }, { kind: 'required', id: 'followup' },
          { kind: 'optional', id: 'example' }, { kind: 'optional', id: 'example' }, { kind: 'incorrect' },
        ] },
        { valid: false, criticalError: false, points: [] },
      ] },
      { name: 'Single point', required: ['conclusion'], runs: [
        { valid: true, criticalError: false, points: [{ kind: 'required', id: 'conclusion' }] },
      ] },
    ],
  });
  expect(report.cases[0]?.runs[0]).toMatchObject({ tpRequired: 2, tpOptional: 1, fp: 2, fnRequired: 1, precision: 3 / 5, requiredRecall: 2 / 3 });
  expect(report.cases[0]?.precision.unavailable).toBe(1);
  expect(report.requiredRecall.mean).toBeCloseTo(2 / 3);
  expect(report.failedRuns).toBe(1);
  expect(report.criticalErrorRate).toBe(1 / 3);
});
