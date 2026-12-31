import { APP_ID } from '../../brand';
import type { KnowledgeScope } from '@abrys/core';
import {
  createKnowledgeNotesReturnState,
  knowledgeNotesScopeKey,
  type KnowledgeNotesReturnState,
} from './knowledgeNotesView';

/**
 * Client view state for the knowledge notes reader.
 *
 * This is client state only. It lives in memory for the
 * session, is keyed by project and scope, and is never
 * written to the database or to storage. A return state
 * is taken once, when the reader returns from a source.
 */
const returnStates = new Map<string, KnowledgeNotesReturnState>();

function viewStateKey(projectId: string, scope: KnowledgeScope): string {
  return `${projectId}:${knowledgeNotesScopeKey(scope)}`;
}

/** Save the state to restore after a source visit. */
export function saveKnowledgeNotesReturnState(
  projectId: string,
  scope: KnowledgeScope,
  state: KnowledgeNotesReturnState,
): void {
  returnStates.set(
    viewStateKey(projectId, scope),
    createKnowledgeNotesReturnState({
      projectId,
      scope,
      sectionId: state.sectionId,
      scrollOffset: state.scrollOffset,
      sectionOffset: state.sectionOffset,
    }),
  );
}

/** Read and remove the return state for one project and scope. */
export function takeKnowledgeNotesReturnState(
  projectId: string,
  scope: KnowledgeScope,
): KnowledgeNotesReturnState | null {
  const key = viewStateKey(projectId, scope);
  const state = returnStates.get(key);
  if (!state) return null;
  returnStates.delete(key);
  return createKnowledgeNotesReturnState({
    projectId: state.projectId,
    scope: state.scope,
    sectionId: state.sectionId,
    scrollOffset: state.scrollOffset,
    sectionOffset: state.sectionOffset,
  });
}

export function resetKnowledgeNotesViewState(): void {
  returnStates.clear();
}

function outlineKey(projectId: string): string {
  return `${APP_ID}.knowledge-notes-outline.${projectId}`;
}

export function readKnowledgeNotesOutline(projectId: string): boolean | null {
  try {
    const value = localStorage.getItem(outlineKey(projectId));
    return value === 'open' ? true : value === 'closed' ? false : null;
  } catch {
    return null;
  }
}

export function saveKnowledgeNotesOutline(projectId: string, open: boolean): void {
  try {
    localStorage.setItem(outlineKey(projectId), open ? 'open' : 'closed');
  } catch {
    // The current reader keeps its setting in memory.
  }
}
