import { deleteChat, listChats, listProjects, updateChat } from '@abrys/core';
import { APP_ID, APP_NAME } from '../brand';
import { Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ctx } from '../app';
import { CreatedProjectFocusProvider } from '../createdProjectFocus';
import { MovedChatFocusProvider } from '../movedChatFocus';
import { newChatLocation } from '../lib/newChat';
import { useSession } from '../session';
import { AppIcon } from './AppIcon';
import { IconButton } from './ui/IconButton';
import { ProfileMenu } from './ProfileMenu';
import { RailProfileMenu } from './RailProfileMenu';
import { Onboarding } from './Onboarding';
import { SidebarProjectRows } from './projects/SidebarProjectRows';
import { SidebarList } from './Sidebar';
import { ProjectDeleteDialog } from './projects/ProjectDeleteDialog';
import { ProjectDialog } from './projects/ProjectDialog';
import { MoveChatDialog } from './projects/MoveChatDialog';
import { listenForDocumentSource } from '../platform/documentWindow';
import { installAppMenu } from '../platform/appMenu';
import { useUpdates } from '../stores/updates';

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
  const { ready, profile, t, theme, locale } = useSession();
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
  const [renamingProjectId, setRenamingProjectId] = useState<string | null>(null);
  const [deletingProjectId, setDeletingProjectId] = useState<string | null>(null);
  const [movingChat, setMovingChat] = useState<string | null>(null);
  // One-time heading focus handoff for a project created from the sidebar.
  // Set only after the create navigation commits, and cleared once the
  // heading receives focus or the user leaves the created project.
  const [createdProjectFocusId, setCreatedProjectFocusId] = useState<string | null>(null);
  const consumeCreatedProjectFocus = useCallback((projectId: string) => {
    setCreatedProjectFocusId((current) => (current === projectId ? null : current));
  }, []);
  // One-time focus handoff after a successful chat move. The dialog sets it
  // after the chats update and before close, so the opener may be gone.
  const [movedChatFocus, setMovedChatFocus] = useState<{ chatId: string; projectId: string | null } | null>(null);
  const requestMovedChatFocus = useCallback((chatId: string, projectId: string | null) => {
    setMovedChatFocus({ chatId, projectId });
  }, []);
  const consumeMovedChatFocus = useCallback(() => {
    setMovedChatFocus(null);
  }, []);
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
  // Latest active project for the delete dialog. The dialog owns its
  // mutation, so its completion callback must read current router state
  // instead of a render captured when the dialog opened.
  const activeProjectIdRef = useRef<string | undefined>(undefined);
  const currentActiveProjectId = projectRouteId ?? draftProjectId ?? chats.data?.find((chat) => chat.id === chatId)?.projectId ?? undefined;
  useEffect(() => {
    activeProjectIdRef.current = currentActiveProjectId;
  }, [currentActiveProjectId]);

  useEffect(() => {
    // Drop a pending handoff when the user leaves the created project
    // before the heading receives focus. Do not clear on unmount: StrictMode
    // re-runs effects, and a cleanup could discard a valid request.
    if (createdProjectFocusId && projectRouteId !== createdProjectFocusId) {
      setCreatedProjectFocusId(null);
    }
  }, [createdProjectFocusId, projectRouteId]);

  useEffect(() => {
    if (!movedChatFocus) return;
    const tryFocus = (element: HTMLButtonElement | null | undefined): boolean => {
      if (!element || element.disabled || element.closest('[inert]') || element.getClientRects().length === 0) return false;
      element.focus();
      return document.activeElement === element;
    };
    // Prefer a visible control for the moved chat. Skip inert sidebar rows
    // when the sidebar is collapsed or its compact overlay is closed.
    const chatLinks = document.querySelectorAll<HTMLButtonElement>(
      `[data-testid="chat-link"][data-chat-id="${CSS.escape(movedChatFocus.chatId)}"]`,
    );
    for (const link of chatLinks) {
      if (tryFocus(link)) { consumeMovedChatFocus(); return; }
    }
    // When the destination project is collapsed, focus its visible row.
    if (movedChatFocus.projectId && tryFocus(document.querySelector<HTMLButtonElement>(
      `[data-testid="project-toggle"][data-project-id="${CSS.escape(movedChatFocus.projectId)}"]`,
    ))) {
      consumeMovedChatFocus();
      return;
    }
    // The sidebar toggle stays visible when the sidebar is closed.
    if (tryFocus(sidebarToggle.current)) consumeMovedChatFocus();
    // Keep the request when no target is ready. The chats, projects, and
    // sidebar state changes above re-run this effect. Never clear it on
    // unmount: StrictMode re-runs effects, and a cleanup could lose it.
  }, [movedChatFocus, chats.data, projects.data, sidebarOpen, consumeMovedChatFocus]);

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

  const updateState = useUpdates((s) => s.state);
  const updateProgressBucket = updateState.status === 'downloading' && updateState.progress != null ? Math.floor(updateState.progress / 10) : null;
  useEffect(() => {
    if (!ready || artifactWindow) return;
    const updates = useUpdates.getState();
    const cleanup = installAppMenu({
      labels: () => ({
        appName: APP_NAME,
        about: t('menu.about', { appName: APP_NAME }),
        services: t('menu.services'),
        hide: t('menu.hide', { appName: APP_NAME }),
        hideOthers: t('menu.hideOthers'),
        showAll: t('menu.showAll'),
        quit: t('menu.quit', { appName: APP_NAME }),
        edit: t('menu.edit'),
        undo: t('menu.undo'),
        redo: t('menu.redo'),
        cut: t('menu.cut'),
        copy: t('menu.copy'),
        paste: t('menu.paste'),
        selectAll: t('menu.selectAll'),
        window: t('menu.window'),
        minimize: t('menu.minimize'),
        close: t('menu.close'),
      }),
      appVersion: async () => {
        try {
          const app = await import('@tauri-apps/api/app');
          return await app.getVersion();
        } catch {
          return '0.1.0';
        }
      },
      updateItem: () => {
        const current = useUpdates.getState().state;
        switch (current.status) {
          case 'available': return { text: t('menu.downloadUpdate'), enabled: true, action: 'download' };
          case 'downloading': return {
            text: current.progress == null ? t('menu.downloadingPlain') : t('menu.downloading', { percent: current.progress }),
            enabled: false,
            action: 'check',
          };
          case 'readyToInstall': return { text: t('menu.restartToUpdate'), enabled: true, action: 'restart' };
          default: return { text: t('menu.checkNow'), enabled: true, action: 'check' };
        }
      },
      onAction: (action) => {
        if (action === 'check') void updates.checkNow();
        else if (action === 'download') void updates.download();
        else void updates.restartToUpdate();
      },
    });
    return () => { void cleanup.then((closed) => closed.close()); };
  }, [ready, artifactWindow, locale, t, updateState.status, updateProgressBucket]);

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

  const activeProjectId = currentActiveProjectId;
  const renamingProject = renamingProjectId ? projects.data?.find((project) => project.id === renamingProjectId) : undefined;

  return (
    <MovedChatFocusProvider request={requestMovedChatFocus} consume={consumeMovedChatFocus}>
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
          <RailProfileMenu name={profile.displayName} label={t}
            onSettings={() => { closeOverlay(); void navigate({ to: '/settings' }); }} />
        </nav>
      )}
      <aside id="app-sidebar" className="sidebar" aria-label={t('a11y.sidebar')} inert={!sidebarOpen}>
        <header>
          <span className="brand">{t('app.name')}</span>
        </header>
        <nav className="sidebar-nav" aria-label={t('nav.navigation')}>
          <button type="button" className="sidebar-nav-item" data-testid="new-chat" onClick={() => void newChat()}><AppIcon name="compose" />{t('nav.newChat')}</button>
          {projects.isSuccess && projects.data.length === 0 ? (
            <button type="button" className="sidebar-nav-item" data-testid="new-project" onClick={() => setCreatingProject(true)}><AppIcon name="folder" />{t('project.create')}</button>
          ) : null}
          <button type="button" className="sidebar-nav-item" data-testid="open-map" onClick={() => { closeOverlay(); void navigate({ to: '/map' }); }}><AppIcon name="map" />{t('nav.map')}</button>
        </nav>
        <SidebarList
          chats={chats.data ?? []}
          {...(chatId ? { activeId: chatId } : {})}
          {...(activeProjectId ? { activeProjectId } : {})}
          onCreateProject={() => setCreatingProject(true)}
          onRenameProject={setRenamingProjectId}
          onDeleteProject={setDeletingProjectId}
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
        <CreatedProjectFocusProvider projectId={createdProjectFocusId} consume={consumeCreatedProjectFocus}>
          <Outlet />
        </CreatedProjectFocusProvider>
      </div>
      {creatingProject ? <ProjectDialog onClose={() => setCreatingProject(false)} onSaved={(project) => {
        closeOverlay();
        // Request heading focus only after the navigation commits. The
        // dialog unmounts and its Modal cleanup runs before this resolves,
        // so native focus restoration happens first and the heading wins.
        void navigate({ to: '/projects/$projectId', params: { projectId: project.id } }).then(
          () => setCreatedProjectFocusId(project.id),
          () => undefined,
        );
      }} /> : null}
      {renamingProject ? <ProjectDialog key={renamingProject.id} project={renamingProject} onClose={() => setRenamingProjectId(null)} onSaved={() => undefined} /> : null}
      {deletingProjectId ? (
        <ProjectDeleteDialog projectId={deletingProjectId} onClose={() => setDeletingProjectId(null)}
          onDeleted={(projectId) => {
            if (activeProjectIdRef.current === projectId) void navigate({ to: '/' });
          }} />
      ) : null}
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
    </MovedChatFocusProvider>
  );
}
