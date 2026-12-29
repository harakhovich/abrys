import type { KnowledgeMapViewport } from './knowledgeMapLayout';
import type { KnowledgeMapReturnState } from './knowledgeMapSelection';

/**
 * Client view state for the knowledge map.
 *
 * This is client state only. It lives in memory for the
 * session, is keyed by project, and is never written to
 * the database or to storage. A return state is taken
 * once, when the map returns from a source.
 */
const viewports = new Map<string, KnowledgeMapViewport>();
const returnStates = new Map<string, KnowledgeMapReturnState>();

export function readKnowledgeMapViewport(projectId: string): KnowledgeMapViewport | null {
  const viewport = viewports.get(projectId);
  return viewport ? { x: viewport.x, y: viewport.y, zoom: viewport.zoom } : null;
}

export function saveKnowledgeMapViewport(projectId: string, viewport: KnowledgeMapViewport): void {
  if (!Number.isFinite(viewport.x) || !Number.isFinite(viewport.y) || !Number.isFinite(viewport.zoom) || viewport.zoom <= 0) {
    return;
  }
  viewports.set(projectId, { x: viewport.x, y: viewport.y, zoom: viewport.zoom });
}

/** Save the state to restore after a source visit. */
export function saveKnowledgeMapReturnState(projectId: string, state: KnowledgeMapReturnState): void {
  returnStates.set(projectId, {
    projectId: state.projectId,
    selection: state.selection
      ? state.selection.kind === 'card'
        ? { kind: 'card', cardId: state.selection.cardId }
        : { kind: 'connection', connectionId: state.selection.connectionId }
      : null,
    view: state.view.kind === 'focus' ? { kind: 'focus', cardId: state.view.cardId } : { kind: 'overview' },
    viewport: state.viewport ? { x: state.viewport.x, y: state.viewport.y, zoom: state.viewport.zoom } : null,
  });
}

/**
 * Read and remove the return state for one project.
 * Returns a copy, or null when no return is pending.
 */
export function takeKnowledgeMapReturnState(projectId: string): KnowledgeMapReturnState | null {
  const state = returnStates.get(projectId);
  if (!state) return null;
  returnStates.delete(projectId);
  return {
    projectId: state.projectId,
    selection: state.selection
      ? state.selection.kind === 'card'
        ? { kind: 'card', cardId: state.selection.cardId }
        : { kind: 'connection', connectionId: state.selection.connectionId }
      : null,
    view: state.view.kind === 'focus' ? { kind: 'focus', cardId: state.view.cardId } : { kind: 'overview' },
    viewport: state.viewport ? { x: state.viewport.x, y: state.viewport.y, zoom: state.viewport.zoom } : null,
  };
}

export function resetKnowledgeMapViewports(): void {
  viewports.clear();
  returnStates.clear();
}
