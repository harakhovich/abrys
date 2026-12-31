import type { MessageRole } from '../domain/types';

/**
 * Knowledge Map and Notes V1 contracts.
 *
 * These types are transport safe. They contain no provider or database
 * types. Persisted DTOs use KnowledgeSourceRef. Generated draft outputs
 * use KnowledgeSourceHandle values. Handles belong to the current run
 * only. The adapter resolves handles before it stores a result.
 */

/** A text span. Offsets use UTF-16 code units. The end offset is exclusive. */
export type KnowledgeSpan = Readonly<{
  start: number;
  end: number;
}>;

/**
 * A stored reference to source text.
 *
 * A message version names the exact visible message content.
 * A passage version names the exact page content and the material version.
 * Use one span object. A half specified span must not compile.
 */
export type KnowledgeSourceRef =
  | Readonly<{
      kind: 'message';
      /** Null for a standalone reader discussion. */
      chatId: string | null;
      documentMaterialId?: string;
      threadId: string;
      messageId: string;
      version: string;
      span?: KnowledgeSpan;
    }>
  | Readonly<{
      kind: 'passage';
      materialId: string;
      version: string;
      /** Page number. The first page is 1. */
      page: number;
      span: KnowledgeSpan;
    }>;

/** One topic account inside a card. It has no separate ID or lifecycle. */
export type KnowledgeDiscussion = Readonly<{
  summary: string;
  sources: readonly KnowledgeSourceRef[];
}>;

/**
 * A saved summary for one card.
 *
 * generatedFromRevision names the card revision. Saving a summary does
 * not change the card revision. Card sources are the only sources.
 */
export type KnowledgeSummary = Readonly<{
  markdown: string;
  openQuestions: readonly string[];
  generatedFromRevision: number;
  sources: readonly KnowledgeSourceRef[];
}>;

export type KnowledgeCard = Readonly<{
  id: string;
  parentId: string | null;
  title: string;
  description: string;
  aliases: readonly string[];
  discussions: readonly KnowledgeDiscussion[];
  revision: number;
  summary?: KnowledgeSummary;
}>;

export type KnowledgeConnectionOrigin = 'discussion' | 'material' | 'inference';

export type KnowledgeConnection = Readonly<{
  id: string;
  fromId: string;
  toId: string;
  directed: boolean;
  label: string;
  explanation: string;
  origin: KnowledgeConnectionOrigin;
  /** Sources that support the from endpoint. */
  fromSources: readonly KnowledgeSourceRef[];
  /** Sources that support the to endpoint. */
  toSources: readonly KnowledgeSourceRef[];
  revision: number;
}>;

export type KnowledgeScope =
  | Readonly<{ kind: 'project' }>
  | Readonly<{ kind: 'card'; cardId: string }>;

/**
 * One published note section.
 *
 * The cards and connections maps name the dependency revisions that
 * this section used. The citations map names inline citation keys.
 */
export type KnowledgeSection = Readonly<{
  id: string;
  title: string;
  markdown: string;
  cards: Readonly<Record<string, number>>;
  connections: Readonly<Record<string, number>>;
  citations: Readonly<Record<string, KnowledgeSourceRef>>;
}>;

/**
 * A published note.
 *
 * revision is the publication revision. It is distinct from the card
 * and connection revisions recorded in each section.
 */
export type KnowledgeNote = Readonly<{
  scope: KnowledgeScope;
  sections: readonly KnowledgeSection[];
  revision: number;
  generatedAt: string;
}>;

export type KnowledgeErrorCode =
  | 'cancelled'
  | 'conflict'
  | 'unavailable'
  | 'invalid-output'
  | 'source-unavailable'
  | 'corrupt-data';

/** A serializable error. The code names the error kind. */
export type KnowledgeError = Readonly<{
  code: KnowledgeErrorCode;
  message: string;
  retryable: boolean;
}>;

/** A compact card for overview and search results. */
export type KnowledgeOverviewCard = Readonly<{
  id: string;
  parentId: string | null;
  title: string;
  description: string;
  childCount: number;
}>;

/** One page of results. nextCursor is null at the end. */
export type KnowledgePage<T> = Readonly<{
  items: readonly T[];
  nextCursor: string | null;
}>;

/** A page request. The cursor is opaque. Omit it for the first page. */
export type KnowledgePageRequest = Readonly<{
  limit: number;
  cursor?: string;
}>;

/** Compact card metadata. It includes aliases and the card revision. */
export type KnowledgeCardMetadata = Readonly<{
  id: string;
  parentId: string | null;
  title: string;
  description: string;
  aliases: readonly string[];
  revision: number;
}>;

/**
 * A compact connection. It includes the revision.
 * It omits stored source locators.
 */
export type KnowledgeCompactConnection = Readonly<{
  id: string;
  fromId: string;
  toId: string;
  directed: boolean;
  label: string;
  explanation: string;
  origin: KnowledgeConnectionOrigin;
  revision: number;
}>;

/**
 * A connection view for one run. It adds source handles to a compact
 * connection. It omits stored source references.
 */
export type KnowledgeConnectionView = KnowledgeCompactConnection &
  Readonly<{
    fromSourceHandles: readonly KnowledgeSourceHandle[];
    toSourceHandles: readonly KnowledgeSourceHandle[];
  }>;

/** One discussion account as seen through source handles. */
export type KnowledgeDiscussionView = Readonly<{
  summary: string;
  sourceHandles: readonly KnowledgeSourceHandle[];
}>;

/**
 * Scoped read ports for one run.
 *
 * The adapter binds the project scope. Methods never accept projectId.
 * List readers take a page request. Singleton readers return null
 * when the target is absent. Reads never write.
 */
export type KnowledgeEngineReads = Readonly<{
  overview: (request: KnowledgePageRequest) => Promise<KnowledgePage<KnowledgeOverviewCard>>;
  card: (id: string) => Promise<KnowledgeCardMetadata | null>;
  children: (id: string, request: KnowledgePageRequest) => Promise<KnowledgePage<KnowledgeOverviewCard>>;
  connections: (id: string, request: KnowledgePageRequest) => Promise<KnowledgePage<KnowledgeCompactConnection>>;
  connection: (id: string) => Promise<KnowledgeConnectionView | null>;
  discussions: (id: string, request: KnowledgePageRequest) => Promise<KnowledgePage<KnowledgeDiscussionView>>;
  source: (handle: KnowledgeSourceHandle) => Promise<KnowledgeSourceExcerpt | null>;
  search: (query: string, request: KnowledgePageRequest) => Promise<KnowledgePage<KnowledgeOverviewCard>>;
}>;

/** A handle for one authorized source in the current run. */
export type KnowledgeSourceHandle = string;

/** A source selection made by a draft. The quote is optional. */
export type KnowledgeSourceSelection = Readonly<{
  handle: KnowledgeSourceHandle;
  quote?: string;
}>;

/** One authorized source passage. */
export type KnowledgeSourceExcerpt = Readonly<{
  handle: KnowledgeSourceHandle;
  text: string;
  role: MessageRole | 'material';
  language?: string;
}>;

/**
 * A batch source. New sources are new. Context sources are context only.
 * The stream key is opaque within the run. The created time is an
 * ISO timestamp when the source time is available.
 */
export type KnowledgeBatchSource = KnowledgeSourceExcerpt &
  Readonly<{
    usage: 'new' | 'context';
    streamKey: string;
    createdAt?: string;
  }>;

/** One model completion request. */
export type KnowledgeCompletionRequest = Readonly<{
  system: string;
  input: string;
  maxOutputTokens: number;
}>;

/** Complete one model request. The adapter captures cancellation. */
export type KnowledgeModelCompletion = (request: KnowledgeCompletionRequest) => Promise<string>;

/** Policy inputs for one run. Budgets are not store fields. */
export type KnowledgeEngineBudgets = Readonly<{
  inputTokens: number;
  outputTokens: number;
  maxReadCalls: number;
  maxReadTextChars: number;
}>;

/**
 * The context for one engine call.
 *
 * Scope is bound in the adapter. The engine receives no database,
 * provider instance, write method, or project ID.
 */
export type KnowledgeEngineContext = Readonly<{
  reads: KnowledgeEngineReads;
  complete: KnowledgeModelCompletion;
  budgets: KnowledgeEngineBudgets;
  signal?: AbortSignal;
  presentMapEvidence?: (presentation: Readonly<{ graphIds: readonly string[]; sourceHandles: readonly string[] }>) => void;
}>;

/** A patch endpoint. It names an existing card or a temporary card. */
export type KnowledgePatchEndpoint =
  | Readonly<{ kind: 'existing'; id: string }>
  | Readonly<{ kind: 'temporary'; id: string }>;

/** A discussion draft. It uses source handles. Core resolves handles. */
export type KnowledgeDiscussionDraft = Readonly<{
  summary: string;
  sources: readonly KnowledgeSourceSelection[];
}>;

export type KnowledgeCreateCard = Readonly<{
  tempId: string;
  parent: KnowledgePatchEndpoint | null;
  title: string;
  description: string;
  aliases: readonly string[];
  discussion: KnowledgeDiscussionDraft;
}>;

export type KnowledgeUpdateCard = Readonly<{
  id: string;
  title?: string;
  description?: string;
  aliases?: readonly string[];
  discussion?: KnowledgeDiscussionDraft;
}>;

export type KnowledgeCreateConnection = Readonly<{
  from: KnowledgePatchEndpoint;
  to: KnowledgePatchEndpoint;
  directed: boolean;
  label: string;
  explanation: string;
  origin: KnowledgeConnectionOrigin;
  fromSources: readonly KnowledgeSourceSelection[];
  toSources: readonly KnowledgeSourceSelection[];
}>;

export type KnowledgeUpdateConnection = Readonly<{
  id: string;
  label?: string;
  explanation?: string;
  directed?: boolean;
  fromSources?: readonly KnowledgeSourceSelection[];
  toSources?: readonly KnowledgeSourceSelection[];
}>;

/**
 * One graph patch. The four arrays are readonly.
 *
 * IDs, revisions, timestamps, and deletion stay outside model authority.
 * UpdateCard cannot change the parent. UpdateConnection cannot change
 * the endpoints or the origin.
 */
export type KnowledgeGraphPatch = Readonly<{
  createCards: readonly KnowledgeCreateCard[];
  updateCards: readonly KnowledgeUpdateCard[];
  createConnections: readonly KnowledgeCreateConnection[];
  updateConnections: readonly KnowledgeUpdateConnection[];
  retireConnections?: readonly Readonly<{ id: string; sources: readonly KnowledgeSourceSelection[] }>[] | undefined;
}>;

export type KnowledgeBuildMapInput = Readonly<{
  catalogue?: Readonly<{
    cards: readonly KnowledgeOverviewCard[];
    connections: readonly Pick<KnowledgeCompactConnection, 'id' | 'fromId' | 'toId' | 'label' | 'directed' | 'origin'>[];
  }>;
  projectContext: string;
  batch: readonly KnowledgeBatchSource[];
  contextAnchor?: Omit<KnowledgeBatchSource, 'handle'>;
  overview: readonly KnowledgeOverviewCard[];
}>;

export type KnowledgeGenerateSummaryInput = Readonly<{
  cardId: string;
  title: string;
  discussions: readonly KnowledgeDiscussionDraft[];
}>;

/** A summary draft. Core stamps the revision after validation. */
export type KnowledgeSummaryDraft = Readonly<{
  markdown: string;
  openQuestions: readonly string[];
  sources: readonly KnowledgeSourceSelection[];
}>;

/** One plan item. The key is temporary. Core owns section IDs. */
export type KnowledgeNotesPlanItem = Readonly<{
  key: string;
  title: string;
  cardIds: readonly string[];
  connectionIds: readonly string[];
  sourceHandles?: readonly KnowledgeSourceHandle[];
}>;

/** Reading order and project guidance for the current publication. */
export type KnowledgeNotesDocumentContext = Readonly<{
  objective?: string;
  outline?: readonly Readonly<{ key: string; title: string }>[];
  written?: readonly Readonly<{ key: string; text: string }>[];
}>;

export type KnowledgeGenerateNotesInput =
  | Readonly<{
      mode: 'complete';
      scope: KnowledgeScope;
      document?: KnowledgeNotesDocumentContext;
      sources?: readonly KnowledgeBatchSource[];
      cardIds: readonly string[];
      connectionIds: readonly string[];
    }>
  | Readonly<{
      mode: 'plan';
      scope: KnowledgeScope;
      document?: KnowledgeNotesDocumentContext;
      sources?: readonly KnowledgeBatchSource[];
      cardIds: readonly string[];
      connectionIds: readonly string[];
    }>
  | Readonly<{
      mode: 'section';
      scope: KnowledgeScope;
      document?: KnowledgeNotesDocumentContext;
      sources?: readonly KnowledgeBatchSource[];
      cardIds: readonly string[];
      connectionIds: readonly string[];
      item: KnowledgeNotesPlanItem;
    }>;

/**
 * One note section draft. Core owns the section ID, the dependency
 * revisions, and the publication date.
 */
export type KnowledgeNotesSectionDraft = Readonly<{
  key: string;
  title: string;
  markdown: string;
  cardIds: readonly string[];
  connectionIds: readonly string[];
  citations: Readonly<Record<string, KnowledgeSourceSelection>>;
}>;

/** A notes result. Core checks the mode against the request. */
export type KnowledgeGenerateNotesResult =
  | Readonly<{ mode: 'complete'; sections: readonly KnowledgeNotesSectionDraft[] }>
  | Readonly<{ mode: 'plan'; items: readonly KnowledgeNotesPlanItem[] }>
  | Readonly<{ mode: 'section'; section: KnowledgeNotesSectionDraft }>;

export type KnowledgeChatContextOrigin =
  | Readonly<{ kind: 'card'; cardId: string }>
  | Readonly<{ kind: 'connection'; connectionId: string }>;

/** A durable chat origin. It names one card or one connection in one project. */
export type KnowledgeChatOrigin = KnowledgeChatContextOrigin;

export type StartKnowledgeDiscussionInput = Readonly<{
  projectId: string;
  origin: KnowledgeChatOrigin;
  title?: string;
  signal?: AbortSignal;
}>;

/** The ordinary chat and main thread created by a Knowledge discussion. */
export type StartKnowledgeDiscussionResult = Readonly<{
  chatId: string;
  mainThreadId: string;
}>;

export type KnowledgeChatOriginReadOptions = Readonly<{
  signal?: AbortSignal;
}>;

export type KnowledgeChatOriginReadResult =
  | Readonly<{ status: 'none' }>
  | Readonly<{ status: 'available'; origin: KnowledgeChatOrigin }>
  | Readonly<{ status: 'unavailable' }>;

export type KnowledgeBuildChatContextInput = Readonly<{
  origin: KnowledgeChatContextOrigin;
  question: string;
  /**
   * Fresh summaries supplied by the caller. Core omits stale or
   * filtered summaries before it uses a summary.
   */
  freshSummaries?: readonly Readonly<{
    cardId: string;
    markdown: string;
  }>[];
}>;

/**
 * Structured chat context. It is not a user message.
 * It writes no memory.
 */
export type KnowledgeChatContextResult = Readonly<{
  context: string;
  sources: readonly KnowledgeSourceSelection[];
  clarificationQuestion?: string;
}>;

/** The selected engine function that builds chat context for one origin. */
export type KnowledgeBuildChatContextFunction = KnowledgeEngine['buildChatContext'];

/** How a saved material selection was obtained. */
export type KnowledgeMaterialSelectionKind = 'selection' | 'anchor';

/**
 * One saved material selection.
 *
 * The text and span name one exact passage. The version
 * names the page fingerprint at verification time. A
 * later build rechecks the current page before it
 * reuses this selection.
 */
export type KnowledgeMaterialSavedSelection = Readonly<{
  kind: KnowledgeMaterialSelectionKind;
  page: number;
  span: KnowledgeSpan;
  text: string;
  version: string;
}>;

/**
 * Persisted read scope for one material in one project.
 *
 * maxPage is the largest page that a read policy may
 * read. policyRevision changes when maxPage changes or
 * when the effective saved selections change. Saved
 * selections stay stored when maxPage narrows. A build
 * reads a saved selection only when its page is within
 * maxPage.
 */
export type KnowledgeMaterialScopeState = Readonly<{
  materialId: string;
  maxPage: number;
  policyRevision: number;
  selections: readonly KnowledgeMaterialSavedSelection[];
}>;

/** The engine contract. It has exactly four named function properties. */
export type KnowledgeEngine = Readonly<{
  buildMap: (ctx: KnowledgeEngineContext, input: KnowledgeBuildMapInput) => Promise<KnowledgeGraphPatch>;
  generateSummary: (ctx: KnowledgeEngineContext, input: KnowledgeGenerateSummaryInput) => Promise<KnowledgeSummaryDraft>;
  generateNotes: (ctx: KnowledgeEngineContext, input: KnowledgeGenerateNotesInput) => Promise<KnowledgeGenerateNotesResult>;
  buildChatContext: (ctx: KnowledgeEngineContext, input: KnowledgeBuildChatContextInput) => Promise<KnowledgeChatContextResult>;
}>;
