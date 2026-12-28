import { useNativeRenameMenu } from '../../hooks/useNativeRenameMenu';
import { nativeChatMenus } from '../../platform/chatMenu';
import { IconButton } from '../ui/IconButton';

type Label = (key: string, vars?: Record<string, string | number>) => string;

export function SidebarProjectActions({ projectId, label, onRename, onDelete }: {
  projectId: string;
  label: Label;
  onRename: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const { openMenu, menuError } = useNativeRenameMenu(projectId);
  const showMenu = (trigger: HTMLButtonElement) => void openMenu(trigger, {
    renameLabel: label('project.rename'),
    deleteLabel: label('project.delete'),
    onRename: () => onRename(projectId),
    onDelete: () => onDelete(projectId),
  });
  if (nativeChatMenus) {
    return (
      <>
        <IconButton
          className="project-actions"
          icon="more"
          size="icon"
          iconSize={16}
          label={label('project.actions')}
          aria-haspopup="menu"
          data-testid="project-row-actions"
          data-project-id={projectId}
          onClick={(event) => showMenu(event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              showMenu(event.currentTarget);
            }
          }}
        />
        {menuError ? <p className="note" role="alert">{label('error.generic')}</p> : null}
      </>
    );
  }
  return (
    <select
      className="project-actions project-actions-select"
      aria-label={label('project.actions')}
      title={label('project.actions')}
      data-testid="project-row-actions"
      data-project-id={projectId}
      defaultValue=""
      onChange={(event) => {
        const action = event.currentTarget.value;
        event.currentTarget.value = '';
        if (action === 'rename') onRename(projectId);
        if (action === 'delete') onDelete(projectId);
      }}
    >
      <option value="" disabled>⋯</option>
      <option value="rename">{label('project.rename')}</option>
      <option value="delete">{label('project.delete')}</option>
    </select>
  );
}
