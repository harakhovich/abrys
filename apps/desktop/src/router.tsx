import { listChats } from '@abrys/core';
import { createRootRoute, createRoute, createRouter, Navigate, Outlet, useNavigate, useParams } from '@tanstack/react-router';
import { lazy, Suspense, useEffect } from 'react';
import { ctx, sourceForChat } from './app';
import { useQuery } from '@tanstack/react-query';
import { useKnowledgeFeatures } from './hooks/useKnowledgeFeatures';
import { useSession } from './session';
import { ChatPage } from './components/ChatPage';
import { Onboarding } from './components/Onboarding';
import { ProjectPage } from './components/ProjectPage';
import { SettingsPage, type SettingsTab } from './components/SettingsPage';
import { Shell } from './components/Shell';
import { newChatLocation } from './lib/newChat';
import { DocumentWorkspace } from './components/reader/DocumentWorkspace';
import { documentLocation, type DocumentSearch } from './lib/documentLocation';
import { DocumentViewer } from './components/DocumentViewer';
// Literal env checks let the build drop the fixture import when the
// flags are off. Do not route this through a helper for that reason.
const knowledgeMapFixtureEnabled =
  import.meta.env.VITE_MOCK === '1' && import.meta.env.VITE_KNOWLEDGE_MAP_FIXTURE === '1';
const KnowledgeMapFixturePageLazy = knowledgeMapFixtureEnabled
  ? lazy(() =>
      import('./components/knowledge/KnowledgeMapFixturePage').then((module) => ({
        default: module.KnowledgeMapFixturePage,
      })),
    )
  : null;
const knowledgeNotesFixtureEnabled =
  import.meta.env.VITE_MOCK === '1' && import.meta.env.VITE_KNOWLEDGE_MAP_FIXTURE === '1';
const KnowledgeNotesFixturePageLazy = knowledgeNotesFixtureEnabled
  ? lazy(() =>
      import('./components/knowledge/KnowledgeNotesFixturePage').then((module) => ({
        default: module.KnowledgeNotesFixturePage,
      })),
    )
  : null;

const rootRoute = createRootRoute({ component: Shell });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: HomeRedirect,
});

const chatRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/chats/$chatId',
  validateSearch: (search: Record<string, unknown>): { threadId?: string; messageId?: string; knowledgeMessage?: string } => ({
    ...(typeof search.threadId === 'string' ? { threadId: search.threadId } : {}),
    ...(typeof search.messageId === 'string' ? { messageId: search.messageId } : {}),
    ...(typeof search.knowledgeMessage === 'string' ? { knowledgeMessage: search.knowledgeMessage } : {}),
  }),
  component: function ChatRoute() {
    const { chatId } = useParams({ from: '/chats/$chatId' });
    const source = chatRoute.useSearch();
    const navigate = useNavigate();
    const { t } = useSession();
    const book = useQuery({ queryKey: ['book', chatId], queryFn: async () => (await sourceForChat(chatId)) ?? null });
    const projectId = book.data?.projectId;
    const materialId = book.data?.id;
    useEffect(() => {
      if (projectId && materialId) {
        void navigate({ ...documentLocation({ projectId, materialId }, { ...source, view: 'chat', chatId }), replace: true });
      }
    }, [projectId, materialId, chatId, source, navigate]);
    if (book.isPending || (projectId && materialId)) return <p role="status">{t('project.loading')}</p>;
    return <ChatPage key={chatId} chatId={chatId} sourceThreadId={source.threadId} sourceMessageId={source.messageId} knowledgeMessage={source.knowledgeMessage} sourceMissing={!!materialId} />;
  },
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  validateSearch: (search: Record<string, unknown>): { tab?: SettingsTab } => {
    const tab = search.tab;
    return tab === 'profile' || tab === 'models' || tab === 'search' || tab === 'appearance' ? { tab } : {};
  },
  component: SettingsPage,
});

const draftRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/new/$draftId',
  validateSearch: (search: Record<string, unknown>): { projectId?: string } =>
    typeof search.projectId === 'string' ? { projectId: search.projectId } : {},
  component: function DraftRoute() {
    const { draftId } = draftRoute.useParams();
    const { projectId } = draftRoute.useSearch();
    return <ChatPage key={draftId} chatId={draftId} isDraft {...(projectId ? { draftProjectId: projectId } : {})} />;
  },
});

const onboardingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/onboarding',
  component: Onboarding,
});

const projectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId',
  validateSearch: (search: Record<string, unknown>): { materials?: boolean } =>
    search.materials ? { materials: true } : {},
  component: function ProjectRoute() {
    const { projectId } = projectRoute.useParams();
    const { materials } = projectRoute.useSearch();
    return <ProjectPage key={projectId} projectId={projectId} openMaterials={materials} />;
  },
});

const ProjectKnowledgePage = lazy(() =>
  import('./components/knowledge/ProjectKnowledgePage').then((module) => ({ default: module.ProjectKnowledgePage })),
);

const mapRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/map',
  validateSearch: (search: Record<string, string | undefined>) =>
    typeof search.card === 'string' && search.card ? { card: search.card } : {},
  component: function MapRoute() {
    const { projectId } = mapRoute.useParams();
    const { card } = mapRoute.useSearch();
    const { t } = useSession();
    const { data, isPending } = useKnowledgeFeatures();
    if (isPending) return <p role="status">{t('project.loading')}</p>;
    if (!data?.map) return <Navigate to="/projects/$projectId" params={{ projectId }} replace />;
    return <Suspense fallback={<p role="status">{t('project.loading')}</p>}><ProjectKnowledgePage key={projectId} projectId={projectId} focusCardId={card} /></Suspense>;
  },
});

const notesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/notes',
  component: function NotesRoute() {
    const { projectId } = notesRoute.useParams();
    const { t } = useSession();
    const { data, isPending } = useKnowledgeFeatures();
    if (isPending) return <p role="status">{t('project.loading')}</p>;
    if (!data?.notes) return <Navigate to="/projects/$projectId" params={{ projectId }} replace />;
    return <Suspense fallback={<p role="status">{t('project.loading')}</p>}><ProjectKnowledgePage key={projectId} projectId={projectId} scope={{ kind: 'project' }} /></Suspense>;
  },
});

function HomeRedirect() {
  const navigate = useNavigate();
  useEffect(() => {
    void (async () => {
      const chats = await listChats(ctx.db);
      const first = chats[0];
      if (first) await navigate({ to: '/chats/$chatId', params: { chatId: first.id }, replace: true });
      else await navigate({ ...newChatLocation(), replace: true });
    })();
  }, [navigate]);
  return <Outlet />;
}

const artifactRoute = createRoute({ getParentRoute: () => rootRoute, path: '/artifacts/$artifactId', component: function ArtifactRoute() {
  const { artifactId } = artifactRoute.useParams();
  return <DocumentViewer key={artifactId} artifactId={artifactId} />;
} });
const readerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/projects/$projectId/read/$materialId',
  validateSearch: (q: Record<string,unknown>): DocumentSearch => ({
    ...(q.view === 'chat' || q.view === 'document' ? { view: q.view } : {}),
    ...(typeof q.knowledgeVersion === 'string' && typeof q.knowledgePage === 'number' &&
      typeof q.knowledgeStart === 'number' && typeof q.knowledgeEnd === 'number' &&
      [q.knowledgePage, q.knowledgeStart, q.knowledgeEnd].every(Number.isSafeInteger) &&
      q.knowledgePage > 0 && q.knowledgeStart >= 0 && q.knowledgeEnd > q.knowledgeStart
      ? { knowledgeVersion: q.knowledgeVersion, knowledgePage: q.knowledgePage, knowledgeStart: q.knowledgeStart, knowledgeEnd: q.knowledgeEnd } : {}),
    ...(typeof q.chatId === 'string' ? { chatId: q.chatId } : {}),
    ...(typeof q.threadId === 'string' ? { threadId: q.threadId } : {}),
    ...(typeof q.messageId === 'string' ? { messageId: q.messageId } : {}),
    ...(typeof q.knowledgeMessage === 'string' ? { knowledgeMessage: q.knowledgeMessage } : {}),
    ...(typeof q.discussion === 'string' ? {discussion:q.discussion} : {}),
    ...(typeof q.source === 'string' && typeof q.marker === 'number' ? {source:q.source,marker:q.marker} : {}),
  }),
  component: function ReadRoute() {
    const params = readerRoute.useParams();
    const search = readerRoute.useSearch();
    return <DocumentWorkspace key={params.projectId + params.materialId} {...params} search={search} />;
  },
});
// Development fixture only. The route is registered only when mock
// mode and the explicit fixture flag are both set at build time.
const knowledgeMapFixtureRoute = knowledgeMapFixtureEnabled && KnowledgeMapFixturePageLazy
  ? createRoute({
      getParentRoute: () => rootRoute,
      path: '/knowledge-map-fixture',
      component: function KnowledgeMapFixtureRoute() {
        const { t } = useSession();
        return (
          <Suspense fallback={<p role="status">{t('knowledgeMap.loading')}</p>}>
            <KnowledgeMapFixturePageLazy />
          </Suspense>
        );
      },
    })
  : null;

const knowledgeNotesFixtureRoute = knowledgeNotesFixtureEnabled && KnowledgeNotesFixturePageLazy
  ? createRoute({
      getParentRoute: () => rootRoute,
      path: '/knowledge-notes-fixture',
      component: function KnowledgeNotesFixtureRoute() {
        const { t } = useSession();
        return (
          <Suspense fallback={<p role="status">{t('knowledgeNotes.loading')}</p>}>
            <KnowledgeNotesFixturePageLazy />
          </Suspense>
        );
      },
    })
  : null;

const routeTree = rootRoute.addChildren([
  readerRoute,
  indexRoute,
  chatRoute,
  draftRoute,
  settingsRoute,
  onboardingRoute,
  projectRoute,
  mapRoute,
  notesRoute,
  artifactRoute,
  ...(knowledgeMapFixtureRoute ? [knowledgeMapFixtureRoute] : []),
  ...(knowledgeNotesFixtureRoute ? [knowledgeNotesFixtureRoute] : []),
]);

export const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
