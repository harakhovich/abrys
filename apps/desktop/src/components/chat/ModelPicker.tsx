import { getChat, getProject, listSelectableModels, projectOverrides, readModelRoles, updateChat, type ModelRef } from '@abrys/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ctx } from '../../app';
import { installedModelsKey, listInstalledModels } from '../../localModels';
import { useSession } from '../../session';

export interface ModelPickerProps {
  chatId: string;
  role?: 'chat' | 'thread';
  disabled: boolean;
  isDraft?: boolean;
  draftProjectId?: string;
  draftModel?: string | null;
  onDraftModelChange?: (value: string | null) => void;
  onProjectModelChange?: (ref: ModelRef | null) => void;
}
export function ModelPicker({ chatId, role = 'chat', disabled, isDraft, draftProjectId, draftModel, onDraftModelChange, onProjectModelChange }: ModelPickerProps) {
  const { t } = useSession();
  const queryClient = useQueryClient();
  const chat = useQuery({ queryKey: ['chat', chatId], enabled: !isDraft, queryFn: () => getChat(ctx.db, chatId) });
  const projectId = isDraft ? draftProjectId : chat.data?.projectId;
  const project = useQuery({ queryKey: ['project', projectId], enabled: Boolean(projectId), queryFn: () => getProject(ctx.db, projectId!) });
  const models = useQuery({ queryKey: ['models'], queryFn: () => listSelectableModels(ctx.db) });
  const installed = useQuery({ queryKey: installedModelsKey, queryFn: ({ signal }) => listInstalledModels(signal) });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => readModelRoles(ctx) });
  const projectRoleOverride = projectRef(project.data?.modelOverridesJson ?? null, role);
  // Match registry.resolve: a thread without its own project/global role falls
  // back to the chat role (including the project's chat override).
  const resolvedRole = role === 'thread' && !projectRoleOverride && !roles.data?.thread ? 'chat' : role;
  const projectOverride = projectRef(project.data?.modelOverridesJson ?? null, resolvedRole);
  const chatOverride = modelRef(isDraft ? draftModel ?? null : chat.data?.modelOverride ?? null);
  const source = chatOverride ? 'chat' : projectOverride ? 'project' : 'default';
  const ref = roles.data?.[resolvedRole];
  const choices = [
    ...(models.data ?? []).map((model) => ({ ...model, displayLabel: shortModelLabel(model.label) })),
    ...(installed.data ?? []).map((model) => ({ ...model, displayLabel: t('localModels.picker', { model: shortModelLabel(model.label) }) })),
  ];
  const defaultModel = ref ? choices.find((model) => model.providerId === ref.providerId && model.modelId === ref.modelId)
    : models.data?.length ? undefined : installed.data?.[0];
  const value = chatOverride || projectOverride || (defaultModel ? `${defaultModel.providerId}::${defaultModel.modelId}` : '');
  const selectedModel = choices.find((model) => `${model.providerId}::${model.modelId}` === value);
  const selectedLabel = selectedModel?.displayLabel ?? t('composer.practice');
  if (!choices.length) return null;
  const prefix = role === 'thread' ? 'thread-' : '';
  return <>
    <label className="composer-model">
      <span className="sr-only">{t('composer.model')}</span>
      {/* Size from the selected label; native selects otherwise measure every option. */}
      <span className="composer-model-size" aria-hidden="true">{selectedLabel}</span>
      <select data-testid={`${prefix}model-picker`} data-source={source} value={value} disabled={disabled} title={selectedLabel}
        onChange={(event) => {
          const [providerId, modelId] = event.target.value.split('::');
          const ref = providerId && modelId ? { providerId, modelId } : null;
          if (onProjectModelChange) { onProjectModelChange(ref); return; }
          const override = ref ? JSON.stringify({ ref }) : null;
          if (isDraft) { onDraftModelChange?.(override); return; }
          void updateChat(ctx.db, chatId, { modelOverride: override, now: ctx.now().toISOString() }).then(() => queryClient.invalidateQueries({ queryKey: ['chat', chatId] }));
        }}>
        {choices.map((model) => <option key={`${model.providerId}-${model.modelId}`} value={`${model.providerId}::${model.modelId}`}>
          {model.displayLabel}
        </option>)}
      </select>
    </label>
    <span className="sr-only" data-testid={`${prefix}model-source`}>
      {source === 'chat' ? t('model.sourceChat') : source === 'project' ? t('model.sourceProject') : t('model.sourceDefault')}
    </span>
  </>;
}
export function shortModelLabel(label: string): string {
  return label.slice(label.lastIndexOf('/') + 1).trim() || label;
}
function modelRef(raw: string | null): string {
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw) as { ref?: { providerId?: string; modelId?: string } };
    return parsed.ref?.providerId && parsed.ref.modelId ? `${parsed.ref.providerId}::${parsed.ref.modelId}` : '';
  } catch { return ''; }
}
function projectRef(raw: string | null, role: 'chat' | 'thread'): string {
  if (!raw) return '';
  try {
    const ref = projectOverrides(raw)[role]?.ref;
    return ref ? `${ref.providerId}::${ref.modelId}` : '';
  } catch { return ''; }
}
