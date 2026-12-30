import { APP_ID } from '../../brand';
import type { KnowledgeMapPoint, KnowledgeMapViewport } from './knowledgeMapLayout';
import type { KnowledgeMapReturnState } from './knowledgeMapSelection';

/**
 * Client view state for the knowledge map.
 *
 * This is client state only. It lives in memory for the
 * session for the viewport and source return state. Card positions
 * use local storage and are keyed by project. A return state is taken
 * once, when the map returns from a source.
 */
const viewports = new Map<string, KnowledgeMapViewport>();
const returnStates = new Map<string, KnowledgeMapReturnState>();

function positionKey(projectId: string): string {
  return `${APP_ID}.knowledge-board.${projectId}`;
}

export function readKnowledgeMapPositions(projectId: string): ReadonlyMap<string, KnowledgeMapPoint> {
  const positions = new Map<string, KnowledgeMapPoint>();
  try {
    const entries = JSON.parse(localStorage.getItem(positionKey(projectId)) ?? '[]');
    if (!Array.isArray(entries)) return positions;
    for (const entry of entries) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' &&
        typeof entry[1] === 'number' && Number.isFinite(entry[1]) &&
        typeof entry[2] === 'number' && Number.isFinite(entry[2])) {
        positions.set(entry[0], { x: entry[1], y: entry[2] });
      }
    }
  } catch {
    return positions;
  }
  return positions;
}

export function saveKnowledgeMapPositions(projectId: string, positions: ReadonlyMap<string, KnowledgeMapPoint>): void {
  try {
    localStorage.setItem(positionKey(projectId), JSON.stringify([...positions].map(([id, { x, y }]) => [id, x, y])));
  } catch {
    // The active board still keeps its positions in memory.
  }
}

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
    ...(state.activeTab ? { activeTab: state.activeTab } : {}),
    selection: state.selection
      ? state.selection.kind === 'card'
        ? { kind: 'card', cardId: state.selection.cardId }
        : { kind: 'connection', connectionId: state.selection.connectionId }
      : null,
    view: state.view.kind === 'focus' ? { kind: 'focus', cardId: state.view.cardId } : { kind: 'overview' },
    viewport: state.viewport ? { x: state.viewport.x, y: state.viewport.y, zoom: state.viewport.zoom } : null,
  });
}

export function readKnowledgeMapReturnState(projectId: string): KnowledgeMapReturnState | null {
  return returnStates.get(projectId) ?? null;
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
    ...(state.activeTab ? { activeTab: state.activeTab } : {}),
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
