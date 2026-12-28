import type { ChatListItem, ChatGroupId } from '../lib/groupChats';
import { groupChats } from '../lib/groupChats';
import { useEffect, useId, useState } from 'react';
import { ChatListRow } from './ChatListRow';
import { AppIcon } from './AppIcon';
import { UnreadDot } from './UnreadDot';
import { IconButton } from './ui/IconButton';
import { SidebarProjectActions } from './projects/SidebarProjectActions';

type Label = (key: string, vars?: Record<string, string | number>) => string;

const labels: Record<ChatGroupId, string> = {
  pinned: 'nav.pinned',
  today: 'nav.today',
  yesterday: 'nav.yesterday',
  week: 'nav.week',
  older: 'nav.older',
};

export function SidebarList({
  chats,
  projects = [],
  activeId,
  onOpen,
  onOpenProject,
  projectRows,
  activeMaterialId,
  onRename,
  onDelete,
  onMove,
  onCreateProject,
  onRenameProject,
  onDeleteProject,
  activeProjectId,
  label,
}: {
  chats: ChatListItem[];
  projects?: Array<{ id: string; title: string }>;
  activeId?: string;
  onOpen: (id: string) => void;
  projectRows?: (projectId: string, chats: ChatListItem[], renderChat: (chat: ChatListItem) => React.ReactNode) => React.ReactNode;
  activeMaterialId?: string;
  onOpenProject?: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete?: (id: string) => void;
  onMove?: (id: string) => void;
  onCreateProject?: () => void;
  onRenameProject?: (id: string) => void;
  onDeleteProject?: (id: string) => void;
  activeProjectId?: string;
  label: Label;
}) {
  const renderChat = (chat: ChatListItem) => <ChatListRow key={chat.id} chat={chat} active={chat.id === activeId}
    onOpen={onOpen} onRename={onRename} onDelete={onDelete} onMove={onMove} label={label} />;
  const groups = groupChats(chats.filter((chat) => !chat.projectId));
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const projectListId = useId();
  useEffect(() => {
    if (activeProjectId) setExpanded((current) => ({ ...current, [activeProjectId]: true }));
  }, [activeProjectId]);
  return (
    <div className="chat-list" data-testid="sidebar">
      {projects.length > 0 ? (
        <section>
          <div className="group-label project-group-label"><span>{label('nav.projects')}</span>
            {onCreateProject ? <IconButton icon="plus" size="icon" iconSize={16} label={label('project.create')} data-testid="new-project" onClick={onCreateProject} /> : null}
          </div>
          {projects.map((project) => {
            const projectChats = chats.filter((chat) => chat.projectId === project.id);
            const contentsId = `${projectListId}-${project.id}`;
            return <div key={project.id} className="sidebar-project">
              <div className={`sidebar-project-row${activeProjectId === project.id ? ' active' : ''}`}>
                <button type="button" className={`project-link-row${activeProjectId === project.id ? ' active' : ''}`}
                  data-testid="project-toggle" data-project-id={project.id} title={label('project.toggleChats')} aria-expanded={!!expanded[project.id]}
                  aria-controls={expanded[project.id] ? contentsId : undefined}
                  onClick={() => setExpanded((current) => ({ ...current, [project.id]: !current[project.id] }))}>
                  <span className="project-chevron" aria-hidden="true">
                    <AppIcon name="chevronRight" size={14} style={{ transform: expanded[project.id] ? 'rotate(90deg)' : undefined }} />
                  </span>
                  <span className="chat-title">{project.title}</span>
                  <UnreadDot
                    count={projectChats.reduce((total, chat) => total + (chat.unreadCount ?? 0), 0)}
                    label={label('unread.messages', { count: projectChats.reduce((total, chat) => total + (chat.unreadCount ?? 0), 0) })}
                    testId="project-unread"
                  />
                </button>
                {onRenameProject && onDeleteProject ? (
                  <SidebarProjectActions projectId={project.id} label={label} onRename={onRenameProject} onDelete={onDeleteProject} />
                ) : null}
              </div>
              {expanded[project.id] ? <div className="project-nested-chats" id={contentsId}>
                {onOpenProject ? <button type="button" className="sidebar-nav-item project-open" data-testid="project-link"
                  aria-current={activeProjectId === project.id && !activeMaterialId && !activeId ? 'page' : undefined} onClick={() => onOpenProject(project.id)}>
                  {label('project.open')}
                </button> : null}
                {projectRows ? projectRows(project.id, projectChats, renderChat) : projectChats.map(renderChat)}
                {!projectRows && !projectChats.length ? <p className="project-chats-placeholder">{label('project.emptyChats')}</p> : null}
              </div> : null}
            </div>;
          })}
        </section>
      ) : null}
      {groups.map((group) => (
        <section key={group.group}>
          <div className="group-label">{label(labels[group.group])}</div>
          {group.chats.map((chat) => (
            <ChatListRow key={chat.id} chat={chat} active={chat.id === activeId}
              onOpen={onOpen} onRename={onRename} onDelete={onDelete} onMove={onMove} label={label} />
          ))}
        </section>
      ))}
    </div>
  );
}
