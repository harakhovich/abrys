import { create } from 'zustand';

interface DocumentUnread {
  responses: Record<string, number>;
  receive: (chatId: string) => void;
  read: (chatId: string) => void;
}

export const useDocumentUnread = create<DocumentUnread>()((set) => ({
  responses: {},
  receive: (chatId) => set(({ responses }) => ({
    responses: { ...responses, [chatId]: (responses[chatId] ?? 0) + 1 },
  })),
  read: (chatId) => set((state) => {
    if (!state.responses[chatId]) return state;
    const responses = { ...state.responses };
    delete responses[chatId];
    return { responses };
  }),
}));
