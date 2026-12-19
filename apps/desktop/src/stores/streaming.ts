import type { SearchNotice, SearchPhase, WebSource } from '@abrys/core';
import { create } from 'zustand';

interface Live {
  messageId: string | null;
  text: string;
  controller: AbortController;
  waitingForResponse: boolean;
  phase: SearchPhase | null;
  notice: SearchNotice | null;
  sources: WebSource[];
}

interface StreamingState {
  byThread: Record<string, Live | undefined>;
  acquire(threadId: string, controller: AbortController): boolean;
  start(threadId: string, messageId: string, controller: AbortController): void;
  append(threadId: string, text: string): void;
  searchState(threadId: string, controller: AbortController, patch: Partial<Pick<Live, 'phase' | 'notice' | 'sources'>>): void;
  settle(threadId: string, controller: AbortController): void;
  finish(threadId: string, controller: AbortController): void;
}

export const useStreaming = create<StreamingState>()((set, get) => ({
  byThread: {},
  acquire: (threadId, controller) => {
    if (get().byThread[threadId]) return false;
    set((state) => ({ byThread: { ...state.byThread, [threadId]: { messageId: null, text: '', controller, waitingForResponse: true, phase: null, notice: null, sources: [] } } }));
    return true;
  },
  start: (threadId, messageId, controller) =>
    set((state) => state.byThread[threadId]?.controller === controller
      ? { byThread: { ...state.byThread, [threadId]: { ...state.byThread[threadId]!, messageId } } }
      : state),
  append: (threadId, text) =>
    set((state) => {
      const current = state.byThread[threadId];
      if (!current) return state;
      const next = current.text + text;
      return { byThread: { ...state.byThread, [threadId]: { ...current, text: next, waitingForResponse: current.waitingForResponse && !next.trim() } } };
    }),
  searchState: (threadId, controller, patch) => set((state) => {
    const current = state.byThread[threadId];
    return current?.controller === controller && !controller.signal.aborted ? { byThread: { ...state.byThread, [threadId]: { ...current, ...patch } } } : state;
  }),
  settle: (threadId, controller) => set((state) => {
    const current = state.byThread[threadId];
    if (current?.controller !== controller) return state;
    return { byThread: { ...state.byThread, [threadId]: { ...current, waitingForResponse: false, phase: null } } };
  }),
  finish: (threadId, controller) => set((state) => state.byThread[threadId]?.controller === controller
    ? { byThread: { ...state.byThread, [threadId]: undefined } }
    : state),
}));
