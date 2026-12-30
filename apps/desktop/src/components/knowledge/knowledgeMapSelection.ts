import type { KnowledgeCard, KnowledgeConnection } from '@abrys/core';
import type { KnowledgeMapView, KnowledgeMapViewport } from './knowledgeMapLayout';

/**
 * Pure selection and return-state rules for the knowledge map.
 *
 * A selection names one card or one connection. A return
 * state names the selection, view, and viewport to restore
 * after a source visit. These functions do not mutate
 * their inputs and do not read hidden state.
 */

/** The current inspector mode. */
export type KnowledgeMapSelection =
  | Readonly<{ kind: 'card'; cardId: string }>
  | Readonly<{ kind: 'connection'; connectionId: string }>;

export type KnowledgeMapInspectorTab = 'content' | 'connections' | 'sources';

export type KnowledgeMapInspectorEntry = Readonly<{
  selection: KnowledgeMapSelection;
  activeTab: KnowledgeMapInspectorTab;
}>;

type Bounds = Readonly<{ left: number; top: number; right: number; bottom: number }>;

export function knowledgeMapPanOffset(card: Bounds, visible: Bounds): Readonly<{ x: number; y: number }> {
  function offset(start: number, end: number, min: number, max: number): number {
    if (start < min || end - start > max - min) return min - start;
    if (end > max) return max - end;
    return 0;
  }
  return {
    x: offset(card.left, card.right, visible.left, visible.right),
    y: offset(card.top, card.bottom, visible.top, visible.bottom),
  };
}

/** State to restore when the map returns from a source. */
export type KnowledgeMapReturnState = Readonly<{
  projectId: string;
  selection: KnowledgeMapSelection | null;
  view: KnowledgeMapView;
  viewport: KnowledgeMapViewport | null;
  activeTab?: KnowledgeMapInspectorTab;
}>;

/** The control to focus when a return state is restored. */
export type KnowledgeMapFocusTarget =
  | Readonly<{ kind: 'card'; cardId: string }>
  | Readonly<{ kind: 'connection'; connectionId: string }>;

export function knowledgeMapCardSelection(cardId: string): KnowledgeMapSelection {
  return { kind: 'card', cardId };
}

export function knowledgeMapConnectionSelection(connectionId: string): KnowledgeMapSelection {
  return { kind: 'connection', connectionId };
}

export function isKnowledgeMapCardSelection(
  selection: KnowledgeMapSelection | null,
): selection is Extract<KnowledgeMapSelection, { kind: 'card' }> {
  return selection?.kind === 'card';
}

export function isKnowledgeMapConnectionSelection(
  selection: KnowledgeMapSelection | null,
): selection is Extract<KnowledgeMapSelection, { kind: 'connection' }> {
  return selection?.kind === 'connection';
}

/** The focus target for one selection. Returns null for no selection. */
export function knowledgeMapFocusTarget(selection: KnowledgeMapSelection | null): KnowledgeMapFocusTarget | null {
  if (!selection) return null;
  return selection.kind === 'card'
    ? { kind: 'card', cardId: selection.cardId }
    : { kind: 'connection', connectionId: selection.connectionId };
}

/** The list item test id for one focus target. */
export function knowledgeMapFocusTestId(target: KnowledgeMapFocusTarget): string {
  return target.kind === 'card'
    ? `knowledge-list-item-${target.cardId}`
    : `knowledge-connection-item-${target.connectionId}`;
}

/**
 * Build a return state from the current map state.
 * The selection and view are copied by value.
 */
export function createKnowledgeMapReturnState(input: Readonly<{
  projectId: string;
  selection: KnowledgeMapSelection | null;
  view: KnowledgeMapView;
  viewport: KnowledgeMapViewport | null;
  activeTab?: KnowledgeMapInspectorTab;
}>): KnowledgeMapReturnState {
  return {
    projectId: input.projectId,
    ...(input.activeTab ? { activeTab: input.activeTab } : {}),
    selection: input.selection
      ? input.selection.kind === 'card'
        ? { kind: 'card', cardId: input.selection.cardId }
        : { kind: 'connection', connectionId: input.selection.connectionId }
      : null,
    view:
      input.view.kind === 'focus'
        ? { kind: 'focus', cardId: input.view.cardId }
        : { kind: 'overview' },
    viewport: input.viewport
      ? { x: input.viewport.x, y: input.viewport.y, zoom: input.viewport.zoom }
      : null,
  };
}

/**
 * Keep a return state for one project and one selection.
 *
 * Returns null when the selection names a card or a
 * connection that the current data does not contain.
 * A null selection is always valid.
 */
export function restoreKnowledgeMapSelection(
  cards: readonly KnowledgeCard[],
  connections: readonly KnowledgeConnection[],
  selection: KnowledgeMapSelection | null,
): KnowledgeMapSelection | null {
  if (!selection) return null;
  if (selection.kind === 'card') {
    return cards.some((card) => card.id === selection.cardId) ? selection : null;
  }
  return connections.some((connection) => connection.id === selection.connectionId) ? selection : null;
}

/**
 * Restore a return state against current data.
 *
 * Returns null when the project differs or when the
 * selection names a missing card or connection. The
 * view falls back to the overview when it names a
 * missing card.
 */
export function restoreKnowledgeMapReturnState(
  projectId: string,
  cards: readonly KnowledgeCard[],
  connections: readonly KnowledgeConnection[],
  state: KnowledgeMapReturnState,
): KnowledgeMapReturnState | null {
  if (state.projectId !== projectId) return null;
  const selection = restoreKnowledgeMapSelection(cards, connections, state.selection);
  if (selection === null && state.selection !== null) return null;
  const focusCardId = state.view.kind === 'focus' ? state.view.cardId : null;
  const view: KnowledgeMapView =
    focusCardId !== null && cards.some((card) => card.id === focusCardId)
      ? { kind: 'focus', cardId: focusCardId }
      : { kind: 'overview' };
  return {
    projectId,
    ...(state.activeTab ? { activeTab: state.activeTab } : {}),
    selection,
    view,
    viewport: state.viewport ? { x: state.viewport.x, y: state.viewport.y, zoom: state.viewport.zoom } : null,
  };
}
