export type Locale = 'ru' | 'en' | 'cs';
export type Direction = 'top_down' | 'bottom_up';
export type ThreadKind = 'main' | 'clarify' | 'where_else' | 'example' | 'rigor' | 'custom';
export type AnchorType = 'message' | 'fragment' | 'document';
export type StyleOp = 'stricter' | 'intuitive' | 'by_example' | 'simpler' | 'solution';
export type MessageRole = 'user' | 'assistant';
export type MessageStatus = 'streaming' | 'complete' | 'stopped' | 'error';
export type MessageKind = 'dialogue' | 'compact_context' | 'branch_merge';

export interface LearnerProfile {
  id: string;
  displayName: string;
  uiLocale: Locale;
  rigor: number;
  abstraction: number;
  direction: Direction;
  socraticLevel: number;
  goals: string | null;
  createdAt: string;
  updatedAt: string;
  remoteAccountId: string | null;
}

export interface Project {
  id: string;
  title: string;
  icon: string;
  color: string | null;
  instructions: string;
  defaultProviderId: string | null;
  defaultModel: string | null;
  pinned: boolean;
  archived: boolean;
  modelOverridesJson: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Chat {
  id: string;
  projectId: string | null;
  title: string;
  sourceMaterialId: string | null;
  titleSource: 'auto' | 'user';
  pinned: boolean;
  archived: boolean;
  providerOverride: string | null;
  modelOverride: string | null;
  forkedFromMessageId: string | null;
  conceptId: string | null;
  unreadCount: number;
  lastReadAt: string | null;
  lastActivityAt: string;
  createdAt: string;
  updatedAt: string;
  mainThreadId?: string;
}

export interface Thread {
  id: string;
  chatId: string;
  parentThreadId: string | null;
  kind: ThreadKind;
  anchorType: AnchorType | null;
  anchorMessageId: string | null;
  anchorMaterialId: string | null;
  anchorPage: number | null;
  anchorStart: number | null;
  anchorEnd: number | null;
  anchorText: string | null;
  forkMessageId: string | null;
  title: string | null;
  status: 'open' | 'closed' | 'archived';
  summary: string | null;
  summaryAt: string | null;
  replyCount: number;
  lastActivityAt: string | null;
  lastReadMessageId: string | null;
  unreadCount: number;
  depth: number;
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  id: string;
  kind: MessageKind;
  metadata: Record<string, unknown>;
  historySeq: number;
  excludedFromContext: boolean;
  deletedAt: string | null;
  threadId: string;
  parentId: string | null;
  role: MessageRole;
  content: string;
  versionOf: string | null;
  editOf: string | null;
  styleOp: StyleOp | null;
  isActiveVersion: boolean;
  pinnedContext: boolean;
  status: MessageStatus;
  error: string | null;
  providerId: string | null;
  model: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  cachedTokens: number | null;
  attachmentsJson: string;
  suggestionsJson: string;
  createdAt: string;
}
