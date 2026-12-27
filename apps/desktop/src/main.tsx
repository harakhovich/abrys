import { readProfile, type LearnerProfile } from '@abrys/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { initApp } from './app';
import { router } from './router';
import { SessionProvider } from './session';
import { useUpdates } from './stores/updates';
import '@fontsource/jetbrains-mono/400.css';
import 'katex/dist/katex.min.css';
import './styles/globals.css';
import './styles/ui.css';
import './styles/chat.css';

const queryClient = new QueryClient();

function Boot() {
  const [state, setState] = useState<{ ready: boolean; profile: LearnerProfile | null; error?: string }>({
    ready: false,
    profile: null,
  });
  useEffect(() => {
    void initApp()
      .then(async (core) => {
        const profile = await readProfile(core);
        setState({ ready: true, profile });
        void useUpdates.getState().initialize();
      })
      .catch((error: unknown) => {
        setState({ ready: true, profile: null, error: error instanceof Error ? error.message : String(error) });
      });
  }, []);
  if (state.error) return <div className="boot">{state.error}</div>;
  return (
    <SessionProvider key={state.ready ? (state.profile?.id ?? 'anon') : 'boot'} ready={state.ready} initialProfile={state.profile}>
      <RouterProvider router={router} />
    </SessionProvider>
  );
}

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <Boot />
      </QueryClientProvider>
    </StrictMode>,
  );
}
