import { listChats } from '@abrys/core';
import { createRootRoute, createRoute, createRouter, Outlet, useNavigate, useParams } from '@tanstack/react-router';
import { useEffect } from 'react';
import { ctx, sourceForChat } from './app';
import { useQuery } from '@tanstack/react-query';
import { useSession } from './session';
import { ChatPage } from './components/ChatPage';
import { MapPage } from './components/MapPage';
import { Onboarding } from './components/Onboarding';
import { ProjectPage } from './components/ProjectPage';
import { SettingsPage, type SettingsTab } from './components/SettingsPage';
import { Shell } from './components/Shell';
import { newChatLocation } from './lib/newChat';
import { DocumentWorkspace } from './components/reader/DocumentWorkspace';
import { documentLocation, type DocumentSearch } from './lib/documentLocation';
import { DocumentViewer } from './components/DocumentViewer';

const rootRoute = createRootRoute({ component: Shell });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: HomeRedirect,
});

const chatRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/chats/$chatId',
  validateSearch: (search: Record<string, unknown>): { threadId?: string; messageId?: string } => ({
    ...(typeof search.threadId === 'string' ? { threadId: search.threadId } : {}),
    ...(typeof search.messageId === 'string' ? { messageId: search.messageId } : {}),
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
    return <ChatPage key={chatId} chatId={chatId} sourceThreadId={source.threadId} sourceMessageId={source.messageId} sourceMissing={!!materialId} />;
  },
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  validateSearch: (search: Record<string, unknown>): { tab?: SettingsTab } => {
    const tab = search.tab;
    return tab === 'profile' || tab === 'memory' || tab === 'models' || tab === 'search' || tab === 'appearance' ? { tab } : {};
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

const mapRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/map',
  component: MapPage,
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
    ...(q.view === 'chat' ? { view: 'chat' } : {}),
    ...(typeof q.chatId === 'string' ? { chatId: q.chatId } : {}),
    ...(typeof q.threadId === 'string' ? { threadId: q.threadId } : {}),
    ...(typeof q.messageId === 'string' ? { messageId: q.messageId } : {}),
    ...(typeof q.discussion === 'string' ? {discussion:q.discussion} : {}),
    ...(typeof q.source === 'string' && typeof q.marker === 'number' ? {source:q.source,marker:q.marker} : {}),
  }),
  component: function ReadRoute() {
    const params = readerRoute.useParams();
    const search = readerRoute.useSearch();
    return <DocumentWorkspace key={params.projectId + params.materialId} {...params} search={search} />;
  },
});
const routeTree = rootRoute.addChildren([readerRoute,indexRoute, chatRoute, draftRoute, settingsRoute, onboardingRoute, projectRoute, mapRoute, artifactRoute]);

export const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
