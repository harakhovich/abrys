import { expect, test } from 'bun:test';
import { summarizeMap } from './mapMetrics';

test('map evaluation counts independent trees, cross-tree connections, and duplicates', () => {
  const cards = [
    { id: '1', parentId: null, title: 'Hardware' },
    { id: '2', parentId: '1', title: 'Memory bandwidth' },
    { id: '3', parentId: null, title: 'Software' },
    { id: '4', parentId: '3', title: 'Batching' },
    { id: '5', parentId: null, title: 'Management' },
    { id: '6', parentId: '1', title: ' MEMORY  BANDWIDTH ' },
  ];
  const baseline = summarizeMap(cards, []);
  expect(baseline.disconnectedComponents).toBe(3);
  const withInference = summarizeMap(cards, [
    { fromId: '2', toId: '4', origin: 'inference', fromSources: [], toSources: [] },
  ]);
  expect(withInference.roots).toBe(3);
  expect(withInference.disconnectedComponents).toBe(2);
  expect(withInference.inferredConnections).toBe(1);
  expect(withInference.duplicateTitleCandidates).toEqual([['memory bandwidth', ['2', '6']]]);
  expect(withInference.connectionsMissingRequiredEvidence).toBe(1);
  expect(summarizeMap([], []).components).toEqual([]);
});
