import type { getProject } from '@abrys/core';
import type { ReactNode, Ref } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import tauriConfig from '../../../src-tauri/tauri.conf.json';
import { iconPlatform } from '../../platform/icons';
import { useSession } from '../../session';
import { AppIcon } from '../AppIcon';
import { Button } from '../ui/button';
import { ProjectOptions } from './ProjectOptions';
import { ProjectTabs, type ProjectTab } from './ProjectTabs';

type Props = Readonly<{
  current: NonNullable<Awaited<ReturnType<typeof getProject>>>;
  active: ProjectTab;
  heading?: Ref<HTMLHeadingElement>;
  search?: ReactNode;
  update?: Readonly<{ run: () => void; busy: boolean; current: boolean; retry?: boolean; disabled?: boolean }>;
  children: ReactNode;
}>;

export function ProjectShell({ current, active, heading, update, search, children }: Props) {
  const { t } = useSession();
  const mainWindow = tauriConfig.app.windows.find(({ label }) => label === 'main');
  const overlay = isTauri() && iconPlatform() === 'macos' && mainWindow &&
    'titleBarStyle' in mainWindow && mainWindow.titleBarStyle === 'Overlay';
  return (
    <main className="project-view" data-testid="project-page" data-mac-overlay={overlay || undefined}>
      <header className="project-heading">
        <h1 ref={heading} tabIndex={-1} title={current.title}>{current.title}</h1>
        <div className="project-tab-row">
          <ProjectTabs projectId={current.id} title={current.title} active={active} />
          <div className="project-tab-actions">
            {search}
            {update && <Button variant="ghost" className="project-update" data-testid="project-knowledge-update"
              data-current={update.current && !update.busy}
              disabled={update.busy || update.disabled} aria-busy={update.busy || undefined}
              title={update.current && !update.busy ? t('knowledgeActions.upToDate') : undefined}
              onClick={update.run}>
              <AppIcon name="refresh" size={16} className={update.busy ? 'project-update-spinning' : ''} />
              {t(update.busy ? 'knowledgeActions.updating' : update.retry ? 'knowledgeActions.retry' : 'knowledgeActions.updateShort')}
            </Button>}
            <ProjectOptions current={current} />
          </div>
        </div>
      </header>
      <div className="project-view-body" data-project-tab={active}>{children}</div>
    </main>
  );
}
