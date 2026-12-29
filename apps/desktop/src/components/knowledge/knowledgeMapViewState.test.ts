import { afterEach, describe, expect, it } from 'vitest';
import {
  readKnowledgeMapViewport,
  resetKnowledgeMapViewports,
  saveKnowledgeMapReturnState,
  saveKnowledgeMapViewport,
  takeKnowledgeMapReturnState,
} from './knowledgeMapViewState';

afterEach(resetKnowledgeMapViewports);

describe('knowledge map viewport client state', () => {
  it('keeps viewports by project', () => {
    saveKnowledgeMapViewport('project-a', { x: 10, y: 20, zoom: 1.5 });
    saveKnowledgeMapViewport('project-b', { x: -5, y: 0, zoom: 0.5 });
    expect(readKnowledgeMapViewport('project-a')).toEqual({ x: 10, y: 20, zoom: 1.5 });
    expect(readKnowledgeMapViewport('project-b')).toEqual({ x: -5, y: 0, zoom: 0.5 });
    expect(readKnowledgeMapViewport('project-c')).toBeNull();
  });

  it('takes a return state once and returns a copy', () => {
    saveKnowledgeMapReturnState('project-a', {
      projectId: 'project-a',
      selection: { kind: 'connection', connectionId: 'connection-incident' },
      view: { kind: 'focus', cardId: 'performance' },
      viewport: { x: 3, y: 4, zoom: 1.25 },
    });
    expect(takeKnowledgeMapReturnState('project-a')).toEqual({
      projectId: 'project-a',
      selection: { kind: 'connection', connectionId: 'connection-incident' },
      view: { kind: 'focus', cardId: 'performance' },
      viewport: { x: 3, y: 4, zoom: 1.25 },
    });
    expect(takeKnowledgeMapReturnState('project-a')).toBeNull();
    expect(takeKnowledgeMapReturnState('project-b')).toBeNull();
  });

  it('returns a copy and ignores an invalid zoom', () => {
    saveKnowledgeMapViewport('project-a', { x: 1, y: 2, zoom: 1 });
    const saved = readKnowledgeMapViewport('project-a')!;
    saveKnowledgeMapViewport('project-a', { x: 9, y: 9, zoom: 0 });
    expect(readKnowledgeMapViewport('project-a')).toEqual({ x: 1, y: 2, zoom: 1 });
    expect(saved).toEqual({ x: 1, y: 2, zoom: 1 });
  });
});
