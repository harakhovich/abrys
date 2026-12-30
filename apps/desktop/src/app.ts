import {
  complete,
  getProject,
  getKnowledgeNotes,
  getKnowledgeMaterialScope,
  setKnowledgeMaterialPageLimit,
  saveKnowledgeMaterialSelections,
  replaceKnowledgeMaterialSelections,
  reconcileKnowledgeProject,
  type KnowledgeMaterialSelectionInput,
  getKnowledgeSourcePreview,
  loadVisibleGraph,
  refreshKnowledgeNotes,
  refreshKnowledgeSummary,
  setKnowledgeConnectionSuppressed,
  startKnowledgeDiscussion,
  updateKnowledgeMap,
  type KnowledgeChatOrigin,
  type KnowledgeMapUpdateInput,
  type KnowledgeScope,
  type KnowledgeSourceRef,
  recoverPdfImports,
  chatBook,
  listChats,
  deleteChat,
  suggestChatTitle,
  updateChat,
  messageSources,
  activeMessages,
  resumeIndexQueue,
  readerFor,
  createRegistry,
  projectMaterials,
  setProjectChatModel,
  tavilySearch,
  readContextConfig,
  readProjectContext,
  saveProjectContext as saveProjectContextCore,
  readMemory,
  PROJECT_MEMORY_WRITE_PROMPT,
  changeMemory,
  undoMemory,
  undoAvailability,
  readSnapshot,
  type MemoryScope,
  MockProvider,
  saveEmbeddingModel,
  testEmbeddingConnection,
  recoverStreaming,
  renameProfile,
  deleteAccount,
  type ConfiguredModel,
  type CoreCtx,
  type ModelRef,
} from '@abrys/core';
import { browserFiles, clearTauriFiles, tauriFiles } from './platform/files';
import { memoryKeychain, tauriDeleteSecret, tauriGetSecret, tauriSetSecret } from './platform/keychain';
import { connectionTestDeps } from './platform/connectionTest';
import { loadNativeIcons } from './platform/icons';
import { parseResponseTokenLimit } from './platform/responseLimit';
import { localInferenceAvailable, localInferenceProvider } from './platform/localInference';
import { useStreaming } from './stores/streaming';
import { APP_ID } from './brand';
import { systemLocale } from './i18n';
import { CHAT_SYSTEM_PROMPT, buildMap, buildChatContext, generateNotes, generateSummary } from 'virtual:abrys/vertical';

export let ctx: CoreCtx;

export const isMockMode = import.meta.env.VITE_MOCK === '1';

export function saveProfileName(name: string) {
  return renameProfile(ctx, name);
}

let clearLocalFiles: () => Promise<void>;

export async function resetLocalProfile() {
  for (const stream of Object.values(useStreaming.getState().byThread)) stream?.controller.abort();
  await deleteAccount(ctx, {
    deleteSecret: isMockMode ? memoryKeychain.deleteSecret : tauriDeleteSecret,
    clearFiles: clearLocalFiles,
    async resetDatabase() {
      if (isMockMode) {
        const { resetWasmSql } = await import('./platform/wasmSql');
        await resetWasmSql();
      } else {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('reset_database');
      }
    },
  });
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(`${APP_ID}.`)) localStorage.removeItem(key);
    }
  } catch {
    // Web storage may be unavailable; the account database is already gone.
  }
}

export function selectProjectModel(projectId: string, ref: ModelRef | null, role: 'chat' | 'thread' = 'chat') {
  return setProjectChatModel(ctx.db, projectId, ref, ctx.now().toISOString(), role);
}

export function loadProjectContext(projectId: string) {
  return readProjectContext(ctx, projectId);
}

export function saveProjectContext(projectId: string, instructions: string, enabled: boolean) {
  return saveProjectContextCore(ctx, { projectId, instructions, enabled });
}

export function loadMemory(scope: MemoryScope) {
  return readMemory(ctx, scope);
}

export function loadMemoryUndo(scope: MemoryScope) {
  return undoAvailability(ctx, scope);
}

export function undoMemoryBatch(scope: MemoryScope, expectedRevision: number) {
  return undoMemory(ctx, scope, expectedRevision);
}

export function restoreMemoryEntry(scope: MemoryScope, id: string, expectedRevision: number) {
  return changeMemory(ctx, scope, [{ operation: 'restore', targets: [id] }], expectedRevision);
}

export function deleteMemoryEntry(scope: MemoryScope, id: string, expectedRevision: number) {
  return changeMemory(ctx, scope, [{ operation: 'delete', targets: [id], confirmed: true }], expectedRevision);
}

export async function loadMemoryOmissions(messageId: string) {
  const snapshot = await readSnapshot(ctx.db, messageId);
  return snapshot?.memory ?? null;
}

export function sourceForChat(chatId: string) {
  return chatBook(ctx.db, chatId);
}

export function projectChats(projectId: string) {
  return listChats(ctx.db, projectId);
}

export function removeConversation(chatId: string) {
  return deleteChat(ctx, chatId);
}

export function reader(projectId: string, materialId: string) {
  return readerFor(ctx, projectId, materialId);
}

export function sourcesForMessage(id: string) {
  return messageSources(ctx, id);
}

export function discussionMessages(threadId: string) {
  return activeMessages(ctx, threadId);
}

type EmbeddingDraft = {
  endpoint: string;
  deployment: string;
  apiKey: string;
  kind?: 'azure_openai' | 'openai_compatible';
};

export async function checkEmbeddingModel(draft: EmbeddingDraft | ConfiguredModel) {
  const deps = await connectionTestDeps();
  const saved = 'providerId' in draft;
  if (saved && !isMockMode) {
    const started = Date.now();
    const model = await ctx.providers.embedding();
    if (model?.id !== draft.providerId || model.modelId !== draft.modelId) {
      return { ok: false, latencyMs: Date.now() - started, error: { code: 'not_found' as const, message: 'Embedding model unavailable', retryable: false } };
    }
    const [vector] = await model.embed(['ping'], 'query');
    if (!vector || vector.length !== model.dim || !vector.every(Number.isFinite)) {
      throw new Error('Invalid embedding response');
    }
    return { ok: true, latencyMs: Date.now() - started, dimension: model.dim, error: undefined };
  }
  const endpoint = saved ? draft.baseUrl : draft.endpoint;
  const kind = saved ? draft.providerKind : draft.kind;
  return testEmbeddingConnection(ctx, {
    source: 'draft',
    providerId: saved ? draft.providerId : crypto.randomUUID(),
    endpoint: kind === 'azure_openai' ? endpoint.replace(/\/openai\/v1\/?$/i, '') : endpoint,
    modelId: saved ? draft.modelId : draft.deployment,
    apiKey: saved ? await deps.getSecret(draft.providerId) ?? '' : draft.apiKey,
    kind: kind === 'openai_compatible' ? kind : 'azure_openai',
  }, deps);
}

export async function configureEmbeddingModel(input: EmbeddingDraft) {
  const providerId = crypto.randomUUID();
  const probe = await checkEmbeddingModel(input);
  if (!probe.ok || !('dimension' in probe) || !probe.dimension) return probe;
  if (isMockMode) await memoryKeychain.setSecret(providerId, input.apiKey.trim()); else await tauriSetSecret(providerId, input.apiKey.trim());
  let ref;
  try {
    ref = await saveEmbeddingModel(ctx, { id: providerId, ...(input.kind ? { kind: input.kind } : {}), endpoint: input.endpoint, deployment: input.deployment, dimension: probe.dimension, hasSecret: true, onlyIfUnset: true });
  } catch (error) {
    try { if (isMockMode) await memoryKeychain.deleteSecret(providerId); else await tauriDeleteSecret(providerId); } catch { /* best-effort rollback of this fresh credential */ }
    throw error;
  }
  const indexing = ctx.providers.reload().then(() => resumeIndexQueue(ctx));
  void indexing.catch(() => undefined);
  return { ...probe, ref, indexing };
}

export function renameConversation(chatId: string, title: string) {
  return updateChat(ctx.db, chatId, { title, titleSource: 'user', now: ctx.now().toISOString() });
}

export function nameConversation(chatId: string) {
  return suggestChatTitle(ctx, chatId);
}

export function materialsFor(projectId: string) {
  return projectMaterials(ctx, projectId, async (url, init) => {
    const request = isMockMode ? fetch : (await import('@tauri-apps/plugin-http')).fetch;
    return request(url, init);
  });
}

async function knowledgeGeneration(projectId: string, signal: AbortSignal) {
  const { provider, model, caps } = await ctx.providers.resolve('chat', { projectId });
  const outputTokens = Math.max(1, Math.min(4096, caps.maxOutputTokens, Math.floor(caps.contextWindow / 4)));
  return {
    budgets: { inputTokens: caps.contextWindow - outputTokens, outputTokens, maxReadCalls: 24, maxReadTextChars: 24000 },
    complete: async ({ system, input, maxOutputTokens }: Parameters<KnowledgeMapUpdateInput['complete']>[0]) => {
      if (import.meta.env.VITE_MOCK === '1') {
        signal.throwIfAborted();
        const { mockKnowledgeCompletion } = await import('./platform/mockKnowledgeCompletion');
        return mockKnowledgeCompletion({ system, input, maxOutputTokens });
      }
      const result = await complete(provider, {
        model, signal, maxOutputTokens,
        messages: [{ role: 'system', content: system }, { role: 'user', content: input }],
      });
      if (result.finishReason !== 'stop') throw new Error('Knowledge completion did not finish.');
      return result.text;
    },
  };
}

export function knowledgeFor(projectId: string) {
  return {
    project: () => getProject(ctx.db, projectId),
    sourceChats: () => projectChats(projectId),
    sourceMaterials: () => materialsFor(projectId).list(),
    graph: async (signal: AbortSignal) => ({
      ...await loadVisibleGraph(ctx.db, projectId, signal),
      suppressed: (await loadVisibleGraph(ctx.db, projectId, signal, 'suppressed')).connections,
    }),
    source: (ref: KnowledgeSourceRef, signal?: AbortSignal) =>
      getKnowledgeSourcePreview(ctx.db, projectId, ref, signal ? { signal } : undefined),
    update: async (signal: AbortSignal, onProgress: KnowledgeMapUpdateInput['onProgress']) =>
      updateKnowledgeMap({
        db: ctx.db, projectId, engine: buildMap, signal, ...(onProgress ? { onProgress } : {}),
        ...await knowledgeGeneration(projectId, signal),
      }),
    notes: (scope: KnowledgeScope) => getKnowledgeNotes(ctx.db, projectId, scope),
    refreshNotes: async (scope: KnowledgeScope, signal: AbortSignal) =>
      refreshKnowledgeNotes({
        db: ctx.db, projectId, engine: generateNotes, scope, signal, now: ctx.now().toISOString(),
        ...await knowledgeGeneration(projectId, signal),
      }),
    refreshSummary: async (cardId: string, signal: AbortSignal) =>
      refreshKnowledgeSummary({
        db: ctx.db, projectId, engine: generateSummary, cardId, signal,
        ...await knowledgeGeneration(projectId, signal),
      }),
    discuss: (origin: KnowledgeChatOrigin) => startKnowledgeDiscussion(ctx, { projectId, origin }),
    suppress: (connectionId: string, suppressed: boolean) =>
      setKnowledgeConnectionSuppressed(ctx.db, projectId, connectionId, suppressed),
  };
}

export function knowledgeMaterialFor(projectId: string, materialId: string) {
  return {
    scope: () => getKnowledgeMaterialScope(ctx.db, projectId, materialId),
    setLimit: async (page: number) => {
      const result = await setKnowledgeMaterialPageLimit(ctx.db, projectId, materialId, page);
      if (result.status === 'saved') await reconcileKnowledgeProject({ db: ctx.db, projectId });
      return result;
    },
    saveSelection: (selections: readonly KnowledgeMaterialSelectionInput[]) =>
      saveKnowledgeMaterialSelections(ctx.db, projectId, materialId, { kind: 'explicit', selections }),
    clear: async () => {
      const result = await replaceKnowledgeMaterialSelections(ctx.db, projectId, materialId, { kind: 'explicit', selections: [] });
      if (result.status === 'saved') await reconcileKnowledgeProject({ db: ctx.db, projectId });
      return result;
    },
  };
}

let opening: Promise<CoreCtx> | null = null;

export function initApp(): Promise<CoreCtx> {
  void loadNativeIcons();
  opening ??= openApp().catch((error: unknown) => {
    opening = null;
    throw error;
  });
  return opening;
}

async function openApp(): Promise<CoreCtx> {
  if (import.meta.env.VITE_MOCK === '1') {
    const { openWasmSql } = await import('./platform/wasmSql');
    const db = await openWasmSql();
    const { mockWebSearch } = await import('./platform/mockWebSearch');
    const files = browserFiles();
    clearLocalFiles = files.clear;
    ctx = {
      webSearch: mockWebSearch,
      db,
      providers: MockProvider.registry({ script: 'echo', tools: true, vision: true }),
      files,
      now: () => new Date(),
      chatSystemPrompt: CHAT_SYSTEM_PROMPT,
    };
  } else {
    clearLocalFiles = clearTauriFiles;
    const { openTauriSql } = await import('./platform/tauriSql');
    const { fetch: tauriFetch } = await import('@tauri-apps/plugin-http');
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('migrate_database', { locale: systemLocale() });
    const db = await openTauriSql();
    const providers = await createRegistry(
      db,
      { fetch: tauriFetch, getSecret: tauriGetSecret },
      {
        maxOutputTokens: parseResponseTokenLimit(import.meta.env.LLM_MAX_OUTPUT_TOKENS),
        ...(await localInferenceAvailable() ? { localProvider: localInferenceProvider() } : {}),
      },
    );
    ctx = {
      db,
      providers,
      webSearch: tavilySearch({ fetch: tauriFetch, getSecret: tauriGetSecret }),
      files: tauriFiles,
      now: () => new Date(),
      chatSystemPrompt: CHAT_SYSTEM_PROMPT,
    };
  }
  ctx.buildKnowledgeChatContext = buildChatContext;
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  ctx.extractPdf = async (bytes, signal) => (await import('./platform/pdfReader')).extractPdf(bytes, signal);
  ctx.config = readContextConfig({ CHAT_RECENT_MESSAGES: import.meta.env.CHAT_RECENT_MESSAGES });
  if (!window.location.pathname.startsWith('/artifacts/')) {
    await recoverStreaming(ctx.db);
    await recoverPdfImports(ctx);
    void resumeIndexQueue(ctx).catch(() => undefined);
  }
  return ctx;
}

export { memoryKeychain };
