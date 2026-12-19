import type { Chat, LearnerProfile, Message, Project, Thread } from '../../domain/types';

export interface ProfileRow {
  id: string;
  display_name: string;
  ui_locale: LearnerProfile['uiLocale'];
  rigor: number;
  abstraction: number;
  direction: LearnerProfile['direction'];
  socratic_level: number;
  goals: string | null;
  created_at: string;
  updated_at: string;
  remote_account_id: string | null;
}

export function mapProfile(r: ProfileRow): LearnerProfile {
  return {
    id: r.id,
    displayName: r.display_name,
    uiLocale: r.ui_locale,
    rigor: r.rigor,
    abstraction: r.abstraction,
    direction: r.direction,
    socraticLevel: r.socratic_level,
    goals: r.goals,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    remoteAccountId: r.remote_account_id,
  };
}

export interface ProjectRow {
  id: string;
  title: string;
  icon: string;
  color: string | null;
  instructions: string;
  default_provider_id: string | null;
  default_model: string | null;
  pinned: number;
  archived: number;
  model_overrides_json: string | null;
  created_at: string;
  updated_at: string;
}

export function mapProject(r: ProjectRow): Project {
  return {
    id: r.id,
    title: r.title,
    icon: r.icon,
    color: r.color,
    instructions: r.instructions,
    defaultProviderId: r.default_provider_id,
    defaultModel: r.default_model,
    pinned: r.pinned === 1,
    archived: r.archived === 1,
    modelOverridesJson: r.model_overrides_json,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export interface ChatRow {
  id: string;
  project_id: string | null;
  title: string;
  source_material_id?: string | null;
  title_source: 'auto' | 'user';
  pinned: number;
  archived: number;
  provider_override: string | null;
  model_override: string | null;
  forked_from_message_id: string | null;
  concept_id: string | null;
  unread_count?: number;
  last_read_at: string | null;
  last_activity_at: string;
  created_at: string;
  updated_at: string;
}

export function mapChat(r: ChatRow): Chat {
  return {
    id: r.id,
    projectId: r.project_id,
    title: r.title,
    sourceMaterialId: r.source_material_id ?? null,
    titleSource: r.title_source,
    pinned: r.pinned === 1,
    archived: r.archived === 1,
    providerOverride: r.provider_override,
    modelOverride: r.model_override,
    forkedFromMessageId: r.forked_from_message_id,
    conceptId: r.concept_id,
    unreadCount: r.unread_count ?? 0,
    lastReadAt: r.last_read_at,
    lastActivityAt: r.last_activity_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export interface ThreadRow {
  id: string;
  chat_id: string | null;
  parent_thread_id: string | null;
  kind: Thread['kind'];
  anchor_type: Thread['anchorType'];
  anchor_message_id: string | null;
  anchor_material_id: string | null;
  anchor_page: number | null;
  anchor_start: number | null;
  anchor_end: number | null;
  anchor_text: string | null;
  fork_message_id: string | null;
  title: string | null;
  status: Thread['status'];
  summary: string | null;
  summary_at: string | null;
  reply_count: number;
  last_activity_at: string | null;
  last_read_message_id: string | null;
  unread_count: number;
  depth: number;
  created_at: string;
  updated_at: string;
}

export function mapThread(r: ThreadRow): Thread {
  return {
    id: r.id,
    chatId: r.chat_id ?? '',
    parentThreadId: r.parent_thread_id,
    kind: r.kind,
    anchorType: r.anchor_type,
    anchorMessageId: r.anchor_message_id,
    anchorMaterialId: r.anchor_material_id,
    anchorPage: r.anchor_page,
    anchorStart: r.anchor_start,
    anchorEnd: r.anchor_end,
    anchorText: r.anchor_text,
    forkMessageId: r.fork_message_id,
    title: r.title,
    status: r.status,
    summary: r.summary,
    summaryAt: r.summary_at,
    replyCount: r.reply_count,
    lastActivityAt: r.last_activity_at,
    lastReadMessageId: r.last_read_message_id,
    unreadCount: r.unread_count,
    depth: r.depth,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export interface MessageRow {
  id: string;
  kind: Message['kind'];
  metadata_json: string;
  history_seq: number;
  excluded_from_context: number;
  deleted_at: string | null;
  thread_id: string;
  parent_id: string | null;
  role: Message['role'];
  content: string;
  version_of: string | null;
  edit_of: string | null;
  style_op: Message['styleOp'];
  is_active_version: number;
  pinned_context: number;
  status: Message['status'];
  error: string | null;
  provider_id: string | null;
  model: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  cached_tokens: number | null;
  attachments_json: string;
  suggestions_json: string;
  created_at: string;
}

export function mapMessage(r: MessageRow): Message {
  return {
    id: r.id,
    kind: r.kind,
    metadata: JSON.parse(r.metadata_json) as Record<string, unknown>,
    historySeq: r.history_seq,
    excludedFromContext: r.excluded_from_context === 1,
    deletedAt: r.deleted_at,
    threadId: r.thread_id,
    parentId: r.parent_id,
    role: r.role,
    content: r.content,
    versionOf: r.version_of,
    editOf: r.edit_of,
    styleOp: r.style_op,
    isActiveVersion: r.is_active_version === 1,
    pinnedContext: r.pinned_context === 1,
    status: r.status,
    error: r.error,
    providerId: r.provider_id,
    model: r.model,
    promptTokens: r.prompt_tokens,
    completionTokens: r.completion_tokens,
    cachedTokens: r.cached_tokens,
    attachmentsJson: r.attachments_json,
    suggestionsJson: r.suggestions_json,
    createdAt: r.created_at,
  };
}
