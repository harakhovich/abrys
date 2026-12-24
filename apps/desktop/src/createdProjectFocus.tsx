import { createContext, useContext, type ReactNode } from 'react';

interface CreatedProjectFocusValue {
  /** Project id created through the sidebar, or null when no focus handoff is pending. */
  projectId: string | null;
  /** Clear a pending handoff for the given project. */
  consume: (projectId: string) => void;
}

const CreatedProjectFocusContext = createContext<CreatedProjectFocusValue | null>(null);

export function CreatedProjectFocusProvider({
  projectId,
  consume,
  children,
}: {
  projectId: string | null;
  consume: (projectId: string) => void;
  children: ReactNode;
}) {
  return (
    <CreatedProjectFocusContext.Provider value={{ projectId, consume }}>
      {children}
    </CreatedProjectFocusContext.Provider>
  );
}

export function useCreatedProjectFocus(): CreatedProjectFocusValue {
  const value = useContext(CreatedProjectFocusContext);
  if (!value) throw new Error('created project focus missing');
  return value;
}
