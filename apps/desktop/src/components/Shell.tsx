import { deleteChat, listChats, listProjects, updateChat } from '@abrys/core';
import { APP_ID, APP_NAME } from '../brand';
import { Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ctx } from '../app';
import { newChatLocation } from '../lib/newChat';
import { useSession } from '../session';
import { AppIcon } from './AppIcon';
import { IconButton } from './ui/IconButton';
import { ProfileMenu } from './ProfileMenu';
import { Onboarding } from './Onboarding';
import { SidebarProjectRows } from './projects/SidebarProjectRows';
import { SidebarList } from './Sidebar';
import { ProjectDialog } from './projects/ProjectDialog';
import { MoveChatDialog } from './projects/MoveChatDialog';
import { listenForDocumentSource } from '../platform/documentWindow';

const compactSidebar = window.matchMedia('(max-width: 800px)');
const sidebarPreference = `${APP_ID}.sidebarCollapsed`;

function readSidebarPreference() {
  try {
    return window.localStorage.getItem(sidebarPreference) === 'true';
  } catch {
    return false;
  }
}

export function Shell() {
  const { ready, profile, t, theme } = useSession();
  const navigate = useNavigate();
  const chatId = useRouterState({ select: (state) => state.location.pathname.match(/\/chats\/([^/]+)/)?.[1] ??
    (state.location.pathname.includes('/read/') && typeof state.location.search.chatId === 'string' ? state.location.search.chatId : undefined) });
  const materialId = useRouterState({ select: (state) => state.location.pathname.match(/\/read\/([^/]+)/)?.[1] });
  const artifactWindow = useRouterState({ select: (state) => state.location.pathname.startsWith('/artifacts/') });
  const [help, setHelp] = useState(false);
  const [compact, setCompact] = useState(() => compactSidebar.matches);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarPreference);
  const sidebarOpen = compact ? overlayOpen : !sidebarCollapsed;
  const sidebarToggle = useRef<HTMLButtonElement>(null);

  const [creatingProject, setCreatingProject] = useState(false);
  const [movingChat, setMovingChat] = useState<string | null>(null);
  const projectRouteId = useRouterState({ select: (state) => state.location.pathname.match(/\/projects\/([^/]+)/)?.[1] });
  const draftProjectId = useRouterState({ select: (state) => state.location.pathname.startsWith('/new/') ? (state.location.search as { projectId?: string }).projectId : undefined });
  const queryClient = useQueryClient();
  const chats = useQuery({
    queryKey: ['chats'],
    enabled: Boolean(profile),
    queryFn: () => listChats(ctx.db),
  });
  const projects = useQuery({
    queryKey: ['projects'],
    enabled: Boolean(profile),
    queryFn: () => listProjects(ctx.db),
  });

  useEffect(() => {
    const onChange = (event: MediaQueryListEvent) => {
      setCompact(event.matches);
      setOverlayOpen(false);
    };
    compactSidebar.addEventListener('change', onChange);
    return () => compactSidebar.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const resolved = theme === 'system' ? undefined : theme;
    if (resolved) document.documentElement.dataset.theme = resolved;
    else delete document.documentElement.dataset.theme;
  }, [theme]);

  useEffect(() => {
    if (artifactWindow) return;
    const subscription = listenForDocumentSource((id, search) => {
      void navigate({ to: '/chats/$chatId', params: { chatId: id }, search });
    }).catch(() => undefined);
    return () => { void subscription.then((unlisten) => unlisten?.()); };
  }, [artifactWindow, navigate]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'n') {
        event.preventDefault();
        void newChat();
      }
      if ((event.metaKey || event.ctrlKey) && event.key === '\\') {
        event.preventDefault();
        if (!event.repeat) toggleSidebar();
      }
      if (event.key === 'Escape') {
        if (help) {
          setHelp(false);
        } else {
          closeOverlay();
        }
      }
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (!typing && event.key === '?') setHelp(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function toggleSidebar() {
    if (compact) {
      setOverlayOpen(!overlayOpen);
    } else {
      const collapsed = !sidebarCollapsed;
      setSidebarCollapsed(collapsed);
      try {
        window.localStorage.setItem(sidebarPreference, String(collapsed));
      } catch {
        // The sidebar still works when local storage is unavailable.
      }
    }
    sidebarToggle.current?.focus();
  }

  function closeOverlay() {
    if (!overlayOpen) return;
    setOverlayOpen(false);
    if (compact) sidebarToggle.current?.focus();
  }

  async function newChat() {
    closeOverlay();
    await navigate(newChatLocation());
  }

  if (!ready) return <div className="boot" data-testid="boot">{APP_NAME}</div>;
  if (!profile) return <Onboarding />;
  if (artifactWindow) return <Outlet />;

  const activeProjectId = projectRouteId ?? draftProjectId ?? chats.data?.find((chat) => chat.id === chatId)?.projectId;

  return (
    <div className="shell" data-sidebar-open={sidebarOpen}>
      <IconButton
        ref={sidebarToggle}
        icon="sidebar"
        size="icon"
        className="nav-toggle"
        data-testid="nav-toggle"
        label={t(sidebarOpen ? 'nav.collapseSidebar' : 'nav.expandSidebar')}
        aria-expanded={sidebarOpen}
        aria-controls="app-sidebar"
        onClick={toggleSidebar}
      />
      {compact && <div className="sidebar-backdrop" aria-hidden="true" onClick={closeOverlay} />}
      {!compact && !sidebarOpen && (
        <nav className="sidebar-rail" aria-label={t('nav.navigation')}>
          <IconButton icon="compose" size="icon" label={t('nav.newChat')} onClick={() => void newChat()} />
        </nav>
      )}
      <aside id="app-sidebar" className="sidebar" aria-label={t('a11y.sidebar')} inert={!sidebarOpen}>
        <header>
          <span className="brand">{t('app.name')}</span>
        </header>
        <nav className="sidebar-nav" aria-label={t('nav.navigation')}>
          <button type="button" className="sidebar-nav-item" data-testid="new-chat" onClick={() => void newChat()}><AppIcon name="compose" />{t('nav.newChat')}</button>
          <button type="button" className="sidebar-nav-item" data-testid="open-map" onClick={() => { closeOverlay(); void navigate({ to: '/map' }); }}><AppIcon name="map" />{t('nav.map')}</button>
        </nav>
        <SidebarList
          chats={chats.data ?? []}
          {...(chatId ? { activeId: chatId } : {})}
          {...(activeProjectId ? { activeProjectId } : {})}
          onCreateProject={() => setCreatingProject(true)}
          onMove={setMovingChat}
          label={t}
          onOpen={(id) => {
            closeOverlay();
            void navigate({ to: '/chats/$chatId', params: { chatId: id } });
          }}
          projects={projects.data ?? []}
          {...(materialId ? { activeMaterialId: materialId } : {})}
          projectRows={(id, projectChats, renderChat) => <SidebarProjectRows projectId={id} chats={projectChats}
            renderChat={renderChat} activeMaterialId={materialId} onOpen={closeOverlay} />}
          onOpenProject={(id) => {
            closeOverlay();
            void navigate({ to: '/projects/$projectId', params: { projectId: id } });
          }}
          onRename={(id, title) => {
            void updateChat(ctx.db, id, { title, titleSource: 'user', now: new Date().toISOString() }).then(() => Promise.all([
              queryClient.invalidateQueries({ queryKey: ['chats'] }),
              queryClient.invalidateQueries({ queryKey: ['chat', id] }),
            ]));
          }}
          onDelete={(id) => {
            if (!window.confirm(t('nav.delete'))) return;
            void deleteChat(ctx, id).then(async () => {
              await queryClient.invalidateQueries({ queryKey: ['chats'] });
              if (id === chatId) {
                const rest = (chats.data ?? []).filter((chat) => chat.id !== id);
                const next = rest[0];
                if (next) await navigate({ to: '/chats/$chatId', params: { chatId: next.id } });
                else {
                  await navigate(newChatLocation());
                }
              }
            });
          }}
        />
        <ProfileMenu name={profile.displayName} label={t}
          onSettings={() => { closeOverlay(); void navigate({ to: '/settings' }); }} />
      </aside>
      <div className="main" inert={compact && overlayOpen}>
        <Outlet />
      </div>
      {creatingProject ? <ProjectDialog onClose={() => setCreatingProject(false)} onSaved={(project) => {
        closeOverlay();
        void navigate({ to: '/projects/$projectId', params: { projectId: project.id } });
      }} /> : null}
      {movingChat ? <MoveChatDialog chatId={movingChat} onClose={() => setMovingChat(null)} /> : null}
      {help ? (
        <div className="palette" data-testid="shortcuts" role="dialog" aria-label={t('shortcuts.title')}>
          <div>
            <p>{t('shortcuts.title')}</p>
            <p>? — {t('shortcuts.help')}</p>
            <p>Ctrl+N — {t('shortcuts.new')}</p>
            <p>⌘/Ctrl+{'\\'} — {t('nav.toggleSidebar')}</p>
            <button type="button" onClick={() => setHelp(false)}>
              {t('a11y.close')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
