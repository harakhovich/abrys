import { describe, expect, it } from 'vitest';
import {
  fixtureCardsForProject,
  fixtureConnectionsForProject,
  KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID,
} from './knowledgeMapFixture';
import {
  createKnowledgeMapReturnState,
  knowledgeMapCardSelection,
  knowledgeMapConnectionSelection,
  knowledgeMapFocusTarget,
  knowledgeMapFocusTestId,
  restoreKnowledgeMapReturnState,
  restoreKnowledgeMapSelection,
} from './knowledgeMapSelection';

const cards = fixtureCardsForProject(KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID);
const connections = fixtureConnectionsForProject(KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID);
const projectId = KNOWLEDGE_MAP_FIXTURE_INTERVIEW_PROJECT_ID;

describe('knowledge map selection return state', () => {
  it('creates a return state that does not share its nested values', () => {
    const state = createKnowledgeMapReturnState({
      projectId,
      selection: knowledgeMapCardSelection('performance'),
      view: { kind: 'focus', cardId: 'performance' },
      viewport: { x: 10, y: 20, zoom: 1.5 },
    });
    expect(state).toEqual({
      projectId,
      selection: { kind: 'card', cardId: 'performance' },
      view: { kind: 'focus', cardId: 'performance' },
      viewport: { x: 10, y: 20, zoom: 1.5 },
    });
    expect(state.selection).not.toBe(knowledgeMapCardSelection('performance'));
  });

  it('maps a selection to its keyboard focus target', () => {
    expect(knowledgeMapFocusTarget(knowledgeMapConnectionSelection('connection-incident'))).toEqual({
      kind: 'connection',
      connectionId: 'connection-incident',
    });
    expect(knowledgeMapFocusTestId({ kind: 'connection', connectionId: 'connection-incident' })).toBe(
      'knowledge-connection-item-connection-incident',
    );
    expect(knowledgeMapFocusTarget(null)).toBeNull();
  });

  it('restores only selections present in the current data', () => {
    expect(restoreKnowledgeMapSelection(cards, connections, knowledgeMapCardSelection('people'))).toEqual({
      kind: 'card',
      cardId: 'people',
    });
    expect(restoreKnowledgeMapSelection(cards, connections, knowledgeMapConnectionSelection('missing'))).toBeNull();
    expect(restoreKnowledgeMapSelection(cards, connections, null)).toBeNull();
  });

  it('restores a return state and falls back to the overview for a missing focus card', () => {
    const restored = restoreKnowledgeMapReturnState(
      projectId,
      cards,
      connections,
      createKnowledgeMapReturnState({
        projectId,
        selection: knowledgeMapConnectionSelection('connection-incident'),
        view: { kind: 'focus', cardId: 'missing' },
        viewport: { x: 1, y: 2, zoom: 1 },
      }),
    );
    expect(restored?.selection).toEqual({ kind: 'connection', connectionId: 'connection-incident' });
    expect(restored?.view).toEqual({ kind: 'overview' });
  });

  it('rejects a return state for another project or a missing selection', () => {
    const state = createKnowledgeMapReturnState({
      projectId,
      selection: knowledgeMapCardSelection('performance'),
      view: { kind: 'focus', cardId: 'performance' },
      viewport: null,
    });
    expect(restoreKnowledgeMapReturnState('other-project', cards, connections, state)).toBeNull();
    expect(
      restoreKnowledgeMapReturnState(projectId, [], connections, state),
    ).toBeNull();
  });
});
