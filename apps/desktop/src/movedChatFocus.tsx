import { createContext, useContext, type ReactNode } from 'react';

interface MovedChatFocusValue {
  /** Record a successful move. The shell focuses a visible target after close. */
  request: (chatId: string, projectId: string | null) => void;
  /** Clear a pending handoff after focus succeeds. */
  consume: () => void;
}

const MovedChatFocusContext = createContext<MovedChatFocusValue | null>(null);

export function MovedChatFocusProvider({
  request,
  consume,
  children,
}: {
  request: (chatId: string, projectId: string | null) => void;
  consume: () => void;
  children: ReactNode;
}) {
  return (
    <MovedChatFocusContext.Provider value={{ request, consume }}>
      {children}
    </MovedChatFocusContext.Provider>
  );
}

export function useMovedChatFocus(): MovedChatFocusValue {
  const value = useContext(MovedChatFocusContext);
  if (!value) throw new Error('moved chat focus missing');
  return value;
}
