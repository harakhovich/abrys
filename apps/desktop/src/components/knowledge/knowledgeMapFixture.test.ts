import { describe, expect, it } from 'vitest';
import { isKnowledgeMapFixtureEnabled } from './knowledgeMapFixture';

describe('isKnowledgeMapFixtureEnabled', () => {
  it('needs both mock mode and the explicit fixture flag', () => {
    expect(isKnowledgeMapFixtureEnabled({ VITE_MOCK: '1', VITE_KNOWLEDGE_MAP_FIXTURE: '1' })).toBe(true);
    expect(isKnowledgeMapFixtureEnabled({ VITE_MOCK: '1' })).toBe(false);
    expect(isKnowledgeMapFixtureEnabled({ VITE_KNOWLEDGE_MAP_FIXTURE: '1' })).toBe(false);
    expect(isKnowledgeMapFixtureEnabled({})).toBe(false);
  });
});
