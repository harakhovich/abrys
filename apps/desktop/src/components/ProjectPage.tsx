import { getProject } from '@abrys/core';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { ctx, projectChats } from '../app';
import { useCreatedProjectFocus } from '../createdProjectFocus';
import { useMaterials } from '../hooks/useMaterials';
import { documentLocation } from '../lib/documentLocation';
import { projectEntries } from '../lib/projectEntries';
import { useSession } from '../session';
import { ProjectSearch, type ProjectSearchResult } from './projects/ProjectSearch';
import { ProjectShell } from './projects/ProjectShell';
import { ProjectChats, useProjectChatDraft } from './projects/ProjectChats';
import { ProjectMaterials } from './projects/ProjectMaterials';

export function ProjectPage({ projectId, openMaterials }: { projectId: string; openMaterials?: boolean | undefined }) {
  const { t, locale } = useSession();
  const navigate = useNavigate();
  const project = useQuery({ queryKey: ['project', projectId], queryFn: () => getProject(ctx.db, projectId) });
  const tab = openMaterials ? 'materials' : 'chats';
  const chatDraft = useProjectChatDraft(projectId);
  const chats = useQuery({ queryKey: ['chats', 'project', projectId], queryFn: () => projectChats(projectId) });
  const materials = useMaterials(projectId);
  const [searches, setSearches] = useState({ chats: '', materials: '' });
  const search = searches[tab];
  const setSearch = (text: string) => setSearches((previous) => ({ ...previous, [tab]: text }));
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
  const query = search.trim().toLocaleLowerCase(locale);
  const entries = projectEntries(chats.data ?? [], materials.data ?? []);
  const results: readonly ProjectSearchResult<string>[] = !query ? []
    : tab === 'chats'
      ? entries.conversations.flatMap(({ id, title }) => {
        const label = title ?? t('nav.newChat');
        return label.toLocaleLowerCase(locale).includes(query) ? [{ id, icon: 'thread', title: label, subtitle: '', value: id }] : [];
      })
      : entries.documents.flatMap(({ material }) => material.title.toLocaleLowerCase(locale).includes(query)
        ? [{ id: material.id, icon: 'file', title: material.title, subtitle: material.author ?? '', value: material.id }] : []);

  return (
    <ProjectShell current={current} active={tab} heading={heading} search={
      <ProjectSearch key={tab} query={search} onQuery={setSearch} results={results}
        placeholder={t(tab === 'chats' ? 'project.searchChats' : 'project.searchMaterials')}
        emptyMessage={t('project.noSearchResults')}
        onPick={(id) => {
          setSearch('');
          if (tab === 'chats') void navigate({ to: '/chats/$chatId', params: { chatId: id } });
          else void navigate(documentLocation({ projectId, materialId: id }));
        }} />
    }>
      <div className="project-view-scroll">
        <div className="project-content-column">
          <div role="tabpanel" id={`project-panel-${tab}`} aria-labelledby={`project-tab-${tab}`}>
            {tab === 'chats' ? (
              <ProjectChats projectId={projectId} projectTitle={current.title} draft={chatDraft} />
            ) : (
              <ProjectMaterials projectId={projectId} />
            )}
          </div>
        </div>
      </div>
    </ProjectShell>
  );
}
