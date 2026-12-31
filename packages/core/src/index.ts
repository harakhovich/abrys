export type { KnowledgeActivity } from './ctx';
export const version = '0.1.0';

export type { SqlDriver, SqlValue } from './db/sqlDriver';
export { migrate, type MigrationStep } from './db/migrate';
export { tx } from './db/tx';
export type { CoreCtx } from './ctx';
export { readMemory, changeMemory, undoMemory, undoAvailability, MemoryConflict } from './memory/service';
export type { MemoryScope, MemoryState, MemoryEntry, MemoryOperation, ActiveMemoryEntry, ArchivedMemoryEntry, DeletedMemoryEntry } from './memory/rules';
export type { LoadedMemoryScope, TurnMemory } from './memory/load';
export { PROJECT_MEMORY_WRITE_PROMPT, PROJECT_MEMORY_WRITE_TOOL, APPLICATION_MEMORY_WRITE_TOOL } from './memory/writePrompt';
export type { FileStore } from './files/memoryFiles';
export { memoryFileStore } from './files/memoryFiles';

export type {
  LearnerProfile,
  Project,
  Chat,
  Thread,
  Message,
  MessageKind,
  Locale,
  Direction,
  ThreadKind,
  StyleOp,
  AnchorType,
} from './domain/types';

export {
  createProject,
  moveChat,
  createChat,
  deleteProject,
  getChat,
  getMessage,
  getProject,
  listProjects,
  listMessages,
  updateChat,
  updateProject,
  deleteChat,
  sendMessage,
  regenerate,
  editUserMessage,
  activeMessages,
  messageVersions,
  activateVersion,
  setPinned,
  lastAssistantMessageId,
  recoverStreaming,
  type SendEvent,
} from './chats/chatService';
export {
  openThread,
  closeThread,
  reopenThread,
  deleteThread,
  listThreads,
  listChatThreads,
  threadCountsFor,
  markThreadRead,
  markChatRead,
  summaryQueue,
  mainThreadId,
} from './chats/threads';
export { looksLikeProblem, repairFragment } from './chats/anchors';
export { compactChat } from './compaction/compact';
export { rollSummary, supersedeSummary, reviseSummariesForMessage } from './compaction/rolling';
export { createKnowledgeNote } from './materials/knowledgeNote';
export { ingestMaterial, reindexMaterial, deleteMaterial, FILE_LIMIT, type IngestSource, type IngestResult } from './materials/ingest';
export { chunkPages } from './materials/chunker';
export { parseByName, parseMarkdown, parsePdf, htmlToMarkdown } from './materials/parse';
export { hybridSearch, indexChunkVector, type SearchHit } from './search/hybrid';
export { parseCitations, saveCitations } from './search/citations';
export { encodeVec, decodeVec, cosine, knn } from './search/vectors';
export {
  assembleContext,
  inputBudget,
  ContextTooSmallError,
  type Item,
  type ContextSnapshot,
  type LayerId,
  type MemoryDiagnostics,
  type MemoryScopeDiagnostics,
  type Summarize,
  type RetrievalMode,
} from './context/assembleContext';
export { estimateTokens, countTokens, estimateThreadTokens } from './context/tokens';
export { buildTurnContext } from './context/buildTurn';
export {
  readProjectContext,
  saveProjectContext,
  type ProjectContext,
} from './context/projectContext';
export { PROJECT_CONTEXT_MAX_LENGTH } from './domain/projectContext';
export { readContextConfig, DEFAULT_RECENT_MESSAGES, type ContextConfig } from './context/config';
export { saveSnapshot, readSnapshot } from './context/snapshot';
export { ancestorPath } from './context/threadPath';

export type {
  LLMProvider,
  EmbeddingProvider,
  ChatRequest,
  ChatMessage,
  ChatChunk,
  ToolCall,
  ToolDefinition,
  LLMError,
  ModelCapabilities,
  ProviderDeps,
} from './llm/types';
export { complete, LLMRequestError } from './llm/types';
export { AzureOpenAIProvider, AzureEmbeddingProvider, azureUrl, buildAzureChatBody } from './llm/azureOpenAI';
export { buildResponsesBody, readResponsesStream } from './llm/responses';
export { OpenAICompatibleProvider } from './llm/openaiCompatible';
export { MockProvider } from './llm/mock';
export { HashEmbedding } from './llm/hashEmbedding';
export { createRegistry, mockRegistry, ModelUnavailableError } from './llm/registry';
export type { ProviderRegistry, ModelRole, ModelRef, Resolved } from './llm/registry';
export { projectOverrides } from './llm/modelOverrides';
export { setProjectChatModel } from './db/repos/projectsRepo';
export { parseSse } from './llm/sse';
export { toLLMError } from './llm/errors';

export {
  ensureProfile,
  readProfile,
  renameProfile,
  completeOnboarding,
  onboardingComplete,
  deleteAccount,
} from './profile/profile';
export { renderTutorSystemPrompt } from './prompts/tutor';
export { renderTurn, threadInstruction } from './prompts/turn';
export { renderFormattingContract, FORMATTING_CONTRACT, FORMATTING_CONTRACT_BRIEF } from './prompts/formattingContract';
export { renderSummaryPrompt, renderTitlePrompt, renderCompactionPrompt } from './prompts/tasks';
export {
  validateAzureProvider,
  validateCompatibleProvider,
  providerErrorCopy,
  azureProviderSchema,
} from './settings/providerConfig';
export {
  saveAzureProvider,
  saveEmbeddingModel,
  saveEmbeddingModel as saveAzureEmbeddingModel,
  saveCompatibleProvider,
  listConfiguredProviders,
  setModelRole,
  readModelRoles,
} from './settings/saveProvider';
export { testEmbeddingConnection } from './settings/testConnection';
export { parseBlocks, diagramValid, type RenderBlock } from './render/blocks';
export { extractTexFormulas, type TexFormula } from './render/texPreview';
export { prepareMarkdown } from './render/markdownSource';
export { ulid } from './domain/ulid';
export { listChats } from './db/repos/chatsRepo';
export { readerFor, chatBook, findMatches, locateExcerpt, quotation, selectionPage, type DocumentDraft, type Discussion, type ReadingState, type PageRange, type Rectangle, type Selection as BookSelection } from './materials/reader';
export { listMaterials } from './db/repos/materialsRepo';
export { projectMaterials, materialFileExtensions } from './materials/projectMaterials';
export { listSelectableModels, listConfiguredModels, type ConfiguredModel } from './db/repos/providersRepo';
export { deleteConfiguredModel, deleteLocalModel, type DeleteLocalModelOptions, type LocalModelFallback } from './settings/deleteModel';
export { testModelConnection, type ConnectionTestInput } from './settings/testConnection';
export { compatibleModelConfig, providerNameFromUrl } from './settings/connectionConfig';
export { setDefaultChatModel, type DefaultModelOptions } from './settings/defaultModel';
export { listPendingSecretDeletions, retrySecretDeletions } from './settings/secretCleanup';
export { getMainThread, getThread } from './db/repos/threadsRepo';
export { getSetting, setSetting } from './db/repos/settingsRepo';

export { setMessageExcluded, deleteMessage } from './chats/messageControls';

export { mergeThread } from './chats/mergeThread';

export { createChatStudyNote, listChatStudyNotes, getStandaloneChatStudyNote, isDocumentSourceAvailable } from './materials/chatStudyNote';
export { generateConversationDocument } from './materials/documents/generate';
export { getConversationDocument, listConversationDocumentParts, getConversationArtifact, deleteConversationDocumentPart, exportConversationDocumentPdf } from './materials/documents/store';
export { DocumentGenerationError, type DocumentPart, type DocumentArtifact, type DocumentState, type ChapterSummary } from './materials/documents/types';

export { tavilySearch, TAVILY_SECRET_ID, SEARCH_LIMITS, webSources, httpUrl, type WebSearch, type WebSearchResult, type WebSource } from './web/search';
export type { SearchNotice, SearchPhase } from './web/chatWithSearch';
export { readWebSearchSettings, readWebSearchKeyPreview, saveWebSearchKey, setWebSearchEnabled, deleteWebSearchKey } from './settings/webSearch';
export {
  checkForUpdate,
  evaluateUpdate,
  readUpdateSettings,
  setAutoDownload,
  shouldAutoCheck,
  shouldAutoDownload,
  UpdateError,
  UPDATE_CHECK_INTERVAL_MS,
  type UpdateBackend,
  type UpdateDecision,
  type UpdateErrorCode,
  type UpdateProgress,
  type UpdateSettings,
} from './updates/updateService';
export type { UpdateKillSwitch, UpdateManifest } from './updates/manifest';
export { updateManifestSchema } from './updates/manifest';
export { compareVersions, isOlderThan, parseVersion } from './updates/version';

export { messageSources } from './search/citations';
export { recoverPdfImports, resumeIndexQueue } from './materials/ingest';

export { suggestChatTitle } from './chats/chatTitle';

export type {
  KnowledgeBatchSource,
  KnowledgeBuildChatContextFunction,
  KnowledgeBuildChatContextInput,
  KnowledgeBuildMapInput,
  KnowledgeCard,
  KnowledgeCardMetadata,
  KnowledgeChatContextOrigin,
  KnowledgeChatOrigin,
  KnowledgeChatOriginReadOptions,
  KnowledgeChatOriginReadResult,
  StartKnowledgeDiscussionInput,
  StartKnowledgeDiscussionResult,
  KnowledgeChatContextResult,
  KnowledgeCompactConnection,
  KnowledgeCompletionRequest,
  KnowledgeConnection,
  KnowledgeConnectionOrigin,
  KnowledgeConnectionView,
  KnowledgeCreateCard,
  KnowledgeCreateConnection,
  KnowledgeDiscussion,
  KnowledgeDiscussionDraft,
  KnowledgeDiscussionView,
  KnowledgeEngine,
  KnowledgeEngineBudgets,
  KnowledgeEngineContext,
  KnowledgeEngineReads,
  KnowledgeError,
  KnowledgeErrorCode,
  KnowledgeGenerateNotesInput,
  KnowledgeGenerateNotesResult,
  KnowledgeGenerateSummaryInput,
  KnowledgeGraphPatch,
  KnowledgeMaterialSavedSelection,
  KnowledgeMaterialScopeState,
  KnowledgeMaterialSelectionKind,
  KnowledgeModelCompletion,
  KnowledgeNote,
  KnowledgeNotesPlanItem,
  KnowledgeNotesDocumentContext,
  KnowledgeNotesSectionDraft,
  KnowledgeOverviewCard,
  KnowledgePage,
  KnowledgePageRequest,
  KnowledgePatchEndpoint,
  KnowledgeScope,
  KnowledgeSection,
  KnowledgeSourceExcerpt,
  KnowledgeSourceHandle,
  KnowledgeSourceRef,
  KnowledgeSourceSelection,
  KnowledgeSpan,
  KnowledgeSummary,
  KnowledgeSummaryDraft,
  KnowledgeUpdateCard,
  KnowledgeUpdateConnection,
} from './knowledge/types';
export { parseKnowledgeGraphPatch } from './knowledge/validation';
export {
  updateKnowledgeMap,
  type KnowledgeBuildMapFunction,
  type KnowledgeMapUpdateInput,
  type KnowledgeMapUpdateProgress,
  type KnowledgeMapUpdateResult,
} from './knowledge/updateKnowledgeMap';
export {
  buildKnowledgeMaterialReadPolicy,
  getKnowledgeMaterialScope,
  replaceKnowledgeMaterialSelections,
  saveKnowledgeMaterialSelections,
  setKnowledgeMaterialPageLimit,
  type KnowledgeMaterialPageLimitResult,
  type KnowledgeMaterialPolicyBuildResult,
  type KnowledgeMaterialPolicyInput,
  type KnowledgeMaterialScopeErrorReason,
  type KnowledgeMaterialScopeOptions,
  type KnowledgeMaterialScopeReadResult,
  type KnowledgeMaterialSelectionInput,
  type KnowledgeMaterialSelectionSourceInput,
  type KnowledgeMaterialSelectionsSaveResult,
} from './knowledge/materialScope';
export {
  checkKnowledgeScopedSourcesCurrent,
  classifyKnowledgePassageRefs,
  loadKnowledgeAuthorizedPassages,
  loadKnowledgeMaterialPolicies,
  resolveKnowledgeScopedSource,
  type KnowledgeScopedMaterialPolicy,
  type KnowledgeScopedSource,
} from './knowledge/scopedSources';
export {
  reconcileKnowledgeProject,
  type KnowledgeReconcileProjectInput,
  type KnowledgeReconcileProjectResult,
} from './knowledge/reconcileProject';
export {
  getKnowledgeSummary,
  refreshKnowledgeSummary,
  type KnowledgeGenerateSummaryFunction,
  type KnowledgeSummaryReadResult,
  type KnowledgeSummaryRefreshInput,
  type KnowledgeSummaryRefreshResult,
  type KnowledgeSummaryStatus,
} from './knowledge/cardSummary';
export {
  getKnowledgeNotes,
  refreshKnowledgeNotes,
  type KnowledgeGenerateNotesFunction,
  type KnowledgeNotesReadResult,
  type KnowledgeNotesRefreshInput,
  type KnowledgeNotesRefreshResult,
  type KnowledgeNoteStatus,
} from './knowledge/knowledgeNotes';
export {
  activateKnowledgeMap, getKnowledgeMapBackgroundConsent, getKnowledgeMapProviderBinding, listActivatedKnowledgeMaps,
  ownsKnowledgeMap, releaseKnowledgeMap, reserveKnowledgeMap, setKnowledgeMapBackgroundConsent,
} from './knowledge/mapActivation';
export { hasBookConversations } from './knowledge/documentSources';
export { readSourceBasedProjectNotes, refreshSourceBasedProjectNotes } from './knowledge/projectNotes';
export { getKnowledgeChatOrigin, startKnowledgeDiscussion } from './knowledge/chatOrigin';
export {
  loadKnowledgeChatContext,
  type KnowledgeChatContextLoadInput,
} from './knowledge/chatContext';
export {
  getKnowledgeCard,
  getKnowledgeChildren,
  getKnowledgeConnections,
  getKnowledgeDiscussions,
  getKnowledgeMapOverview,
  getKnowledgeSourcePreview,
  searchKnowledgeCards,
  type KnowledgeNavigationCard,
  type KnowledgeNavigationCardFreshness,
  type KnowledgeNavigationConnection,
  type KnowledgeNavigationConnectionDirection,
  type KnowledgeNavigationOptions,
  type KnowledgeSourcePreview,
} from './knowledge/navigation';
export {
  planKnowledgeNotePublication,
  publishKnowledgeNote,
  type KnowledgeNotePlanDisposition,
  type KnowledgeNotePlanEntry,
  type KnowledgeNotePlanInput,
  type KnowledgeNotePlanResult,
  type KnowledgeNotePublicationInput,
  type KnowledgeNotePublicationResult,
} from './knowledge/notePlan';

export { setKnowledgeConnectionSuppressed } from './knowledge/storage';
export { loadVisibleGraph } from './knowledge/navigation';
