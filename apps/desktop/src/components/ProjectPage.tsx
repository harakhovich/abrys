import { createChat, getProject, type ModelRef } from '@abrys/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { ctx, selectProjectModel } from '../app';
import { useCreatedProjectFocus } from '../createdProjectFocus';
import { useSendMessage } from '../hooks/useSendMessage';
import { useSession } from '../session';
import { newChatLocation } from '../lib/newChat';
import { ChatComposer } from './chat/ChatComposer';
import { ProjectShell } from './projects/ProjectShell';
import { ProjectChats } from './projects/ProjectChats';
import { ProjectMaterials } from './projects/ProjectMaterials';

export function ProjectPage({ projectId, openMaterials }: { projectId: string; openMaterials?: boolean | undefined }) {
  const { t } = useSession();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const project = useQuery({ queryKey: ['project', projectId], queryFn: () => getProject(ctx.db, projectId) });
  const tab = openMaterials ? 'materials' : 'chats';
  const [question, setQuestion] = useState('');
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
    <ProjectShell current={current} active={tab} heading={heading}>
      <div className="project-view-scroll">
        <div className="project-content-column">
          <div role="tabpanel" id={`project-panel-${tab}`} aria-labelledby={`project-tab-${tab}`}>
            {tab === 'chats' ? (
              <>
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
                {creation.isError || change.isError ? (
                  <p className="note" role="alert">
                    {t('error.generic')}
                  </p>
                ) : null}
                <ProjectChats projectId={projectId} />
              </>
            ) : <ProjectMaterials projectId={projectId} />}
          </div>
        </div>
      </div>
    </ProjectShell>
  );
}
