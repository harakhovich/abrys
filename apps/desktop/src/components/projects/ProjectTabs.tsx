import { Link } from '@tanstack/react-router';
import { useKnowledgeFeatures } from '../../hooks/useKnowledgeFeatures';
import { useKnowledgeGeneration } from '../../hooks/useKnowledgeGeneration';
import { useSession } from '../../session';
import { AppIcon } from '../AppIcon';

const projectTabs = ['chats', 'materials', 'map', 'notes'] as const;
export type ProjectTab = (typeof projectTabs)[number];

export function ProjectTabs({ projectId, title, active }: {
  projectId: string;
  title: string;
  active: ProjectTab;
}) {
  const { t } = useSession();
  const { data: features } = useKnowledgeFeatures();
  const map = useKnowledgeGeneration(projectId, 'map');
  const notes = useKnowledgeGeneration(projectId, 'notes');
  const busy = { map: map?.kind === 'running', notes: notes?.kind === 'running', chats: false, materials: false };
  const tabs = projectTabs.filter((tab) => tab === 'chats' || tab === 'materials' || features?.[tab]);
  return (
    <div className="project-tabs project-workspace-tabs" role="tablist" aria-label={title}>
      {tabs.map((name, index) => (
        <Link
          key={name}
          to={name === 'map' ? '/projects/$projectId/map' : name === 'notes' ? '/projects/$projectId/notes' : '/projects/$projectId'}
          params={{ projectId }}
          search={name === 'materials' ? { materials: true } : {}}
          role="tab"
          id={`project-tab-${name}`}
          data-testid={`project-tab-${name}`}
          aria-selected={active === name}
          aria-busy={busy[name] || undefined}
          aria-controls={active === name ? `project-panel-${name}` : undefined}
          tabIndex={active === name ? 0 : -1}
          onKeyDown={(event) => {
            const targets: Partial<Record<string, ProjectTab>> = {
              ArrowRight: tabs[(index + 1) % tabs.length],
              ArrowLeft: tabs[(index + tabs.length - 1) % tabs.length],
              Home: tabs[0],
              End: tabs[tabs.length - 1],
            };
            if (event.key === ' ') {
              event.preventDefault();
              event.currentTarget.click();
            }
            const next = Object.hasOwn(targets, event.key) ? targets[event.key] : undefined;
            if (next) {
              event.preventDefault();
              const target = document.getElementById(`project-tab-${next}`);
              target?.focus();
              target?.click();
            }
          }}
        >
          {name === 'map' ? t('knowledgeMap.navMap') : name === 'notes' ? t('knowledgeMap.navNotes') : t(`project.${name}`)}
          {busy[name] && <AppIcon name="refresh" size={14} className="project-update-spinning" />}
        </Link>
      ))}
    </div>
  );
}
