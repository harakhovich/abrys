import { getProject } from '@abrys/core';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { ctx } from '../app';
import { useCreatedProjectFocus } from '../createdProjectFocus';
import { useSession } from '../session';
import { ProjectShell } from './projects/ProjectShell';
import { ProjectChats, useProjectChatDraft } from './projects/ProjectChats';
import { ProjectMaterials } from './projects/ProjectMaterials';

export function ProjectPage({ projectId, openMaterials }: { projectId: string; openMaterials?: boolean | undefined }) {
  const { t } = useSession();
  const project = useQuery({ queryKey: ['project', projectId], queryFn: () => getProject(ctx.db, projectId) });
  const tab = openMaterials ? 'materials' : 'chats';
  const chatDraft = useProjectChatDraft(projectId);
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

  return (
    <ProjectShell current={current} active={tab} heading={heading}>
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
