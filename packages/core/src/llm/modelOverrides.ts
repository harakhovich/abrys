import type { ModelParams, ModelRef, ModelRole } from './registry';

type Override = { ref?: ModelRef; params?: ModelParams };
type ProjectOverrides = Partial<Record<ModelRole, Override>>;

export function projectOverrides(raw: string | null): ProjectOverrides {
  if (!raw) return {};
  const parsed = JSON.parse(raw) as ProjectOverrides & Override;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  // Earlier project composers stored a chat override at the root.
  if (parsed.ref && !parsed.chat) {
    const { ref, params, ...roles } = parsed;
    return { ...roles, chat: { ref, params } };
  }
  return parsed;
}

export function withProjectChatModel(raw: string | null, ref: ModelRef | null, role: 'chat' | 'thread' = 'chat'): string | null {
  const roles = projectOverrides(raw);
  const chat = { ...roles[role] };
  if (ref) chat.ref = ref;
  else delete chat.ref;
  if (Object.keys(chat).length) roles[role] = chat;
  else delete roles[role];
  return Object.keys(roles).length ? JSON.stringify(roles) : null;
}
