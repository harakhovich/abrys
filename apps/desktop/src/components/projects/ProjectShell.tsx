import type { getProject } from '@abrys/core';
import type { ReactNode, Ref } from 'react';
import { ProjectHeader } from './ProjectHeader';
import { ProjectTabs, type ProjectTab } from './ProjectTabs';

type Props = Readonly<{
  current: NonNullable<Awaited<ReturnType<typeof getProject>>>;
  active: ProjectTab;
  heading?: Ref<HTMLHeadingElement>;
  actions?: ReactNode;
  children: ReactNode;
}>;

export function ProjectShell({ current, active, heading, actions, children }: Props) {
  return (
    <main className="project-view" data-testid="project-page">
      <ProjectHeader current={current} heading={heading} />
      <div className="project-tab-row">
        <ProjectTabs projectId={current.id} title={current.title} active={active} />
        {actions ? <div className="project-tab-actions">{actions}</div> : null}
      </div>
      <div className="project-view-body" data-project-tab={active}>{children}</div>
    </main>
  );
}
