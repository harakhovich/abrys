import type { getProject } from '@abrys/core';
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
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
  heading?: RefObject<HTMLHeadingElement | null>;
  search: ReactNode;
  update?: Readonly<{ run: () => void; busy: boolean; stale?: boolean }>;
  children: ReactNode;
}>;

export function ProjectShell({ current, active, heading, update, search, children }: Props) {
  const { t } = useSession();
  const defaultHeading = useRef<HTMLHeadingElement>(null);
  const titleRef = heading ?? defaultHeading;
  const [truncated, setTruncated] = useState(false);
  useLayoutEffect(() => {
    const element = titleRef.current;
    if (!element) return;
    const measure = () => setTruncated(element.scrollWidth > element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [current.title, titleRef]);
  const mainWindow = tauriConfig.app.windows.find(({ label }) => label === 'main');
  const overlay = isTauri() && iconPlatform() === 'macos' && mainWindow &&
    'titleBarStyle' in mainWindow && mainWindow.titleBarStyle === 'Overlay';
  return (
    <main className="project-view" data-testid="project-page" data-mac-overlay={overlay || undefined}>
      <header className="project-heading" data-testid="project-heading">
        <div className="project-title-row">
          <h1 ref={titleRef} tabIndex={-1} title={truncated ? current.title : undefined}>{current.title}</h1>
          <div className="project-title-actions">
            {update && <Button variant="ghost" className="project-update" data-testid="project-knowledge-update"
              disabled={update.busy} aria-busy={update.busy || undefined}
              title={update.stale && !update.busy ? t('knowledgeState.updateAvailable') : undefined}
              onClick={update.run}>
              <AppIcon name="refresh" size={16} className={update.busy ? 'project-update-spinning' : ''} />
              {t(update.busy ? 'knowledgeActions.updating' : 'knowledgeActions.updateShort')}
            </Button>}
            {search}
            <ProjectOptions current={current} />
          </div>
        </div>
        <div className="project-tab-row" data-testid="project-tab-row">
          <ProjectTabs projectId={current.id} title={current.title} active={active} />
        </div>
      </header>
      <div className="project-divider" data-testid="project-divider" aria-hidden="true" />
      <div className="project-view-body" data-project-tab={active}>{children}</div>
    </main>
  );
}
