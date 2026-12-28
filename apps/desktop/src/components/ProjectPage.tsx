import { createChat, deleteProject, getProject, type ModelRef } from '@abrys/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { ctx, selectProjectModel } from '../app';
import { useCreatedProjectFocus } from '../createdProjectFocus';
import { useSendMessage } from '../hooks/useSendMessage';
import { useSession } from '../session';
import { newChatLocation } from '../lib/newChat';
import { useNativeRenameMenu } from '../hooks/useNativeRenameMenu';
import { nativeChatMenus } from '../platform/chatMenu';
import { Button } from './ui/button';
import { IconButton } from './ui/IconButton';
import { ChatComposer } from './chat/ChatComposer';
import { Modal } from './ui/Modal';
import { ProjectChats } from './projects/ProjectChats';
import { ProjectContextDialog } from './projects/ProjectContextDialog';
import { ProjectDialog } from './projects/ProjectDialog';
import { ProjectMaterials } from './projects/ProjectMaterials';
import { MemoryView } from './memory/MemoryView';

export function ProjectPage({ projectId, openMaterials }: { projectId: string; openMaterials?: boolean | undefined }) {
  const { t } = useSession();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const project = useQuery({ queryKey: ['project', projectId], queryFn: () => getProject(ctx.db, projectId) });
  const tabs = ['chats', 'materials'] as const;
  const [tab, setTab] = useState<(typeof tabs)[number]>(openMaterials ? 'materials' : 'chats');
  const [question, setQuestion] = useState('');
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const { openMenu, menuError } = useNativeRenameMenu(projectId);
  const sending = useSendMessage();
  const creating = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const createdFocus = useCreatedProjectFocus();
  useEffect(() => {
    // Focus the heading only for a project just created from the sidebar.
    // The request arrives after navigation commits, so it survives cached
    // and delayed project data and the mobile inert overlay. Clear it only
    // after focus succeeds, and never clear it on unmount: StrictMode
    // re-runs effects, and a cleanup could discard a valid request.
    if (!project.data || createdFocus.projectId !== projectId || !heading.current) return;
    heading.current.focus();
    if (document.activeElement === heading.current) createdFocus.consume(projectId);
  }, [project.data, projectId, createdFocus.projectId, createdFocus.consume]);

  const change = useMutation({
    mutationFn: (ref: ModelRef | null) => selectProjectModel(projectId, ref),
    onSuccess: async () => {
      await queries.invalidateQueries({ queryKey: ['project', projectId] });
    },
  });
  const creation = useMutation({
    mutationFn: async () => {
      const text = question.trim();
      if (!text) {
        await navigate(newChatLocation(projectId));
        return null;
      }
      const chat = await createChat(ctx, { projectId });
      if (text && chat.mainThreadId) {
        void sending.sendTo({ chatId: chat.id, threadId: chat.mainThreadId }, text);
      }
      return chat;
    },
    onSuccess: async (chat) => {
      if (!chat) return;
      await queries.invalidateQueries({ queryKey: ['chats'] });
      await navigate({ to: '/chats/$chatId', params: { chatId: chat.id } });
    },
    onSettled: () => {
      creating.current = false;
    },
  });
  const removal = useMutation({
    mutationFn: () => deleteProject(ctx, projectId),
    onSuccess: async () => {
      await Promise.all([
        queries.invalidateQueries({ queryKey: ['projects'] }),
        queries.invalidateQueries({ queryKey: ['chats'] }),
      ]);
      await navigate({ to: '/' });
    },
  });

  if (project.isPending)
    return (
      <main className="project-page">
        <p role="status">{t('project.loading')}</p>
      </main>
    );
  if (project.isError || !project.data)
    return (
      <main className="project-page">
        <p role="alert">{t('project.notFound')}</p>
      </main>
    );
  const current = project.data;

  return (
    <main className="project-page" data-testid="project-page">
      <div className="project-shell">
        <header className="project-heading">
          <div className="project-identity">
            <h1 ref={heading} tabIndex={-1}>{current.title}</h1>
          </div>
          <div className="project-options">
            <Button variant="secondary" size="action" data-testid="project-context-action" onClick={() => setContextOpen(true)}>
              {t('project.contextAction')}
            </Button>
            <Button
              variant="secondary"
              size="action"
              data-testid="project-memory-action"
              aria-haspopup="dialog"
              onClick={() => setMemoryOpen(true)}
            >
              {t('project.memoryAction')}
            </Button>
            {nativeChatMenus ? (
              <IconButton
                icon="more"
                size="icon"
                label={t('project.actions')}
                aria-haspopup="menu"
                data-testid="project-actions"
                onClick={(event) => void openMenu(event.currentTarget, {
                  renameLabel: t('project.rename'),
                  deleteLabel: t('project.delete'),
                  onRename: () => setEditing(true),
                  onDelete: () => setDeleting(true),
                })}
              />
            ) : (
              <select
                className="message-actions-native"
                aria-label={t('project.actions')}
                data-testid="project-actions"
                value=""
                onChange={(event) => {
                  if (event.target.value === 'rename') setEditing(true);
                  if (event.target.value === 'delete') setDeleting(true);
                }}
              >
                <option value="" disabled>⋯</option>
                <option value="rename">{t('project.rename')}</option>
                <option value="delete">{t('project.delete')}</option>
              </select>
            )}
          </div>
        </header>
        <ChatComposer
          text={question}
          onTextChange={setQuestion}
          onSubmit={() => {
            if (creating.current) return;
            creating.current = true;
            creation.mutate();
          }}
          onStop={() => undefined}
          sending={false}
          busy={creation.isPending || change.isPending}
          submitTestId="project-chat"
          placeholder={t('project.newChatPlaceholder', { project: current.title })}
          model={{
            chatId: '',
            isDraft: true,
            draftProjectId: projectId,
            draftModel: null,
            onProjectModelChange: (ref) => change.mutate(ref),
          }}
        />
        {creation.isError || change.isError || menuError ? (
          <p className="note" role="alert">
            {t('error.generic')}
          </p>
        ) : null}
        <div className="project-tabs" role="tablist" aria-label={current.title}>
          {tabs.map((name, index) => (
            <button
              key={name}
              type="button"
              role="tab"
              id={`project-tab-${name}`}
              data-testid={`project-tab-${name}`}
              aria-selected={tab === name}
              aria-controls={`project-panel-${name}`}
              tabIndex={tab === name ? 0 : -1}
              onClick={() => setTab(name)}
              onKeyDown={(event) => {
                const next =
                  event.key === 'ArrowRight'
                    ? (index + 1) % tabs.length
                    : event.key === 'ArrowLeft'
                      ? (index + tabs.length - 1) % tabs.length
                      : event.key === 'Home'
                        ? 0
                        : event.key === 'End'
                          ? tabs.length - 1
                          : null;
                if (next === null) return;
                event.preventDefault();
                setTab(tabs[next]!);
                document.getElementById(`project-tab-${tabs[next]}`)?.focus();
              }}
            >
              {t(`project.${name}`)}
            </button>
          ))}
        </div>
        <div role="tabpanel" id={`project-panel-${tab}`} aria-labelledby={`project-tab-${tab}`}>
          {tab === 'chats' ? <ProjectChats projectId={projectId} /> : null}
          {tab === 'materials' ? <ProjectMaterials projectId={projectId} /> : null}
        </div>
      </div>
      {contextOpen ? <ProjectContextDialog key={projectId} projectId={projectId} onClose={() => setContextOpen(false)} /> : null}
      {memoryOpen ? (
        <Modal title={current.title} onClose={() => setMemoryOpen(false)}>
          <div data-testid="project-memory-panel">
            <MemoryView key={projectId} scope={{ scope: 'project', projectId }} />
          </div>
          <div className="dialog-actions">
            <Button variant="secondary" onClick={() => setMemoryOpen(false)}>{t('a11y.close')}</Button>
          </div>
        </Modal>
      ) : null}
      {editing ? <ProjectDialog project={current} onClose={() => setEditing(false)} onSaved={() => undefined} /> : null}
      {deleting ? (
        <Modal title={t('project.delete')} onClose={() => setDeleting(false)} busy={removal.isPending}>
          <p>{t('project.deleteWarning')}</p>
          {removal.isError ? <p role="alert">{t('error.generic')}</p> : null}
          <div className="dialog-actions">
            <Button variant="secondary" disabled={removal.isPending} onClick={() => setDeleting(false)}>
              {t('project.cancel')}
            </Button>
            <Button
              variant="danger"
              data-testid="confirm-delete-project"
              disabled={removal.isPending}
              onClick={() => removal.mutate()}
            >
              {t('project.delete')}
            </Button>
          </div>
        </Modal>
      ) : null}
    </main>
  );
}
