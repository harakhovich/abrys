import {
  complete,
  getSetting,
  setSetting,
  activateKnowledgeMap,
  getKnowledgeMapBackgroundConsent,
  getKnowledgeMapProviderBinding,
  setKnowledgeMapBackgroundConsent,
  listActivatedKnowledgeMaps,
  ownsKnowledgeMap,
  releaseKnowledgeMap,
  reserveKnowledgeMap,
  ulid,
  getProject,
  getChat,
  hasBookConversations,
  readSourceBasedProjectNotes,
  readKnowledgeSourceCounts,
  refreshSourceBasedProjectNotes,
  getKnowledgeMaterialScope,
  setKnowledgeMaterialPageLimit,
  saveKnowledgeMaterialSelections,
  replaceKnowledgeMaterialSelections,
  reconcileKnowledgeProject,
  type KnowledgeMaterialSelectionInput,
  getKnowledgeSourcePreview,
  loadVisibleGraph,
  setKnowledgeConnectionSuppressed,
  startKnowledgeDiscussion,
  updateKnowledgeMap,
  KnowledgeOutputLimitError,
  type KnowledgeChatOrigin,
  type KnowledgeMapUpdateInput,
  type KnowledgeMapUpdateResult,
  type KnowledgeNotesProgress,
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
import { localInferenceAvailable, localInferenceProvider, localProviderId } from './platform/localInference';
import { useStreaming } from './stores/streaming';
import { APP_ID } from './brand';
import { systemLocale } from './i18n';
import { CHAT_SYSTEM_PROMPT, buildMap, buildChatContext, generateNotes } from 'virtual:abrys/vertical';

import { createKnowledgeScheduler, type KnowledgeGenerationKind, type KnowledgeScheduler } from './knowledgeScheduler';

export let ctx: CoreCtx;
let knowledgeScheduler: KnowledgeScheduler | undefined;

export const isMockMode = import.meta.env.VITE_MOCK === '1';

export function saveProfileName(name: string) {
  return renameProfile(ctx, name);
}

let clearLocalFiles: () => Promise<void>;

export async function resetLocalProfile() {
  for (const stream of Object.values(useStreaming.getState().byThread)) stream?.controller.abort();
  delete ctx.onKnowledgeActivity;
  await knowledgeScheduler?.close();
  knowledgeScheduler = undefined;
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

export async function selectProjectModel(projectId: string, ref: ModelRef | null, role: 'chat' | 'thread' = 'chat') {
  await setProjectChatModel(ctx.db, projectId, ref, ctx.now().toISOString(), role);
  if (role === 'chat') await knowledgeScheduler?.activity({ kind: 'execution-changed', projectId });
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

const knowledgeFeatureKeys = { map: 'knowledge.map.enabled', notes: 'knowledge.notes.enabled' } as const;

type KnowledgeFeature = keyof typeof knowledgeFeatureKeys;

async function isKnowledgeEnabled(feature: KnowledgeFeature, db = ctx.db): Promise<boolean> {
  return await getSetting<boolean>(db, knowledgeFeatureKeys[feature]) === true;
}

export async function readKnowledgeFeatures(): Promise<Readonly<Record<KnowledgeFeature, boolean>>> {
  const [map, notes] = await Promise.all([isKnowledgeEnabled('map'), isKnowledgeEnabled('notes')]);
  return { map, notes };
}

export async function saveKnowledgeFeature({ feature, enabled }: { feature: KnowledgeFeature; enabled: boolean }) {
  await setSetting(ctx.db, knowledgeFeatureKeys[feature], enabled);
  if (!enabled) knowledgeScheduler?.cancelGenerations(feature);
  if (feature === 'map') await knowledgeScheduler?.activity({ kind: 'execution-changed', projectId: null });
  return readKnowledgeFeatures();
}

async function requireKnowledgeFeature(feature: KnowledgeFeature) {
  if (!(await isKnowledgeEnabled(feature))) throw new DOMException('Knowledge feature disabled.', 'AbortError');
}

async function knowledgeGeneration(projectId: string, signal: AbortSignal, background = false) {
  if (background && !isMockMode) await ctx.providers.reload();
  const { provider, model, caps } = await ctx.providers.resolve('chat', { projectId });
  const requiresConsent = background && !isMockMode && provider.id !== localProviderId;
  const consent = requiresConsent ? await getKnowledgeMapProviderBinding(ctx.db, provider.id, model) : null;
  const canPublish = async (db: CoreCtx['db']) => !requiresConsent || (consent !== null &&
    (await getKnowledgeMapProviderBinding(db, provider.id, model))?.binding === consent.binding &&
    await getKnowledgeMapBackgroundConsent(db, projectId) === consent.binding);
  if (!(await canPublish(ctx.db))) return null;
  const taskTokenLimit = 16_384;
  const inputReserve = Math.min(taskTokenLimit, Math.ceil(caps.contextWindow * 0.75));
  const outputTokens = Math.max(1, Math.min(taskTokenLimit, caps.maxOutputTokens, caps.contextWindow - inputReserve));
  const inputTokens = Math.min(taskTokenLimit, caps.contextWindow - outputTokens);
  return {
    budgets: { inputTokens, outputTokens, maxReadCalls: 24, maxReadTextChars: 24000 },
    canPublish,
    complete: async ({ system, input, maxOutputTokens }: Parameters<KnowledgeMapUpdateInput['complete']>[0], requestSignal = signal) => {
      if (import.meta.env.VITE_MOCK === '1') {
        requestSignal.throwIfAborted();
        const { mockKnowledgeCompletion } = await import('./platform/mockKnowledgeCompletion');
        return mockKnowledgeCompletion({ system, input, maxOutputTokens });
      }
      const current = await ctx.providers.resolve('chat', { projectId });
      if (current.provider !== provider || current.model !== model || !(await canPublish(ctx.db))) {
        throw new DOMException('Aborted', 'AbortError');
      }
      requestSignal.throwIfAborted();
      const result = await complete(provider, {
        model, signal: requestSignal, maxOutputTokens,
        messages: [{ role: 'system', content: system }, { role: 'user', content: input }],
      });
      requestSignal.throwIfAborted();
      if (result.finishReason === 'length') throw new KnowledgeOutputLimitError();
      if (result.finishReason !== 'stop') throw new Error('Knowledge completion did not finish.');
      return result.text;
    },
  };
}

async function runMapUpdate(
  projectId: string,
  signal: AbortSignal,
  onProgress: KnowledgeMapUpdateInput['onProgress'],
  { background = false, retryEmpty = false }: Readonly<{ background?: boolean; retryEmpty?: boolean }> = {},
): Promise<KnowledgeMapUpdateResult | null> {
  if (!(await isKnowledgeEnabled('map'))) return null;
  const owner = ulid();
  const now = () => ctx.now().getTime();
  if (background && !(await getProject(ctx.db, projectId))) return null;
  if (!(await reserveKnowledgeMap(ctx.db, projectId, owner, now()))) {
    return { status: 'error', error: { code: 'conflict', message: 'Another window owns the map update.', retryable: true } };
  }
  const execution = new AbortController();
  const linked = AbortSignal.any([signal, execution.signal]);
  let renewal: Promise<void> | null = null;
  const keepAlive = setInterval(() => {
    if (renewal) return;
    renewal = reserveKnowledgeMap(ctx.db, projectId, owner, now()).then((owned) => {
      if (!owned) execution.abort();
    }).catch(() => execution.abort()).finally(() => { renewal = null; });
  }, 30_000);
  try {
    const generation = await knowledgeGeneration(projectId, linked, background);
    if (!generation) return null;
    return await updateKnowledgeMap({
      db: ctx.db, projectId, engine: buildMap, signal: linked, budgets: generation.budgets,
      retryEmpty,
      ...(background ? { execution: { maxCompletions: 20, maxElapsedMs: 300_000 } } : {}),
      ownsRun: async (db) => await ownsKnowledgeMap(db, projectId, owner, now()) && await isKnowledgeEnabled('map', db) && await generation.canPublish(db),
      complete: async (request, requestSignal) => {
        await requireKnowledgeFeature('map');
        return generation.complete(request, requestSignal);
      },
      ...(onProgress ? { onProgress } : {}),
    });
  } finally {
    clearInterval(keepAlive);
    await renewal;
    await releaseKnowledgeMap(ctx.db, projectId, owner);
  }
}

export async function leaveKnowledgeChat(chatId: string): Promise<void> {
  const projectId = (await getChat(ctx.db, chatId))?.projectId;
  if (projectId) knowledgeScheduler?.leaveChat(projectId);
}

async function runNotesRefresh(projectId: string, signal: AbortSignal, onProgress: (progress: KnowledgeNotesProgress) => void) {
  onProgress({ stage: 'reading' });
  await requireKnowledgeFeature('notes');
  const generation = await knowledgeGeneration(projectId, signal);
  if (!generation) throw new Error('Notes model unavailable.');
  return refreshSourceBasedProjectNotes({
    db: ctx.db, projectId, engine: generateNotes, signal, onProgress, now: ctx.now().toISOString(), ...generation,
    canPublish: (db) => isKnowledgeEnabled('notes', db),
    complete: async (request) => {
      await requireKnowledgeFeature('notes');
      return generation.complete(request);
    },
  });
}

export function knowledgeFor(projectId: string) {
  return {
    project: () => getProject(ctx.db, projectId),
    sourceChats: () => projectChats(projectId),
    incompleteBookCoverage: () => hasBookConversations(ctx.db, projectId),
    sourceCounts: (kind: KnowledgeGenerationKind, signal?: AbortSignal) =>
      readKnowledgeSourceCounts(ctx.db, projectId, kind === 'map', signal),
    sourceMaterials: () => materialsFor(projectId).list(),
    graph: async (signal: AbortSignal) => {
      await requireKnowledgeFeature('map');
      return {
        ...await loadVisibleGraph(ctx.db, projectId, signal, 'active'),
        suppressed: (await loadVisibleGraph(ctx.db, projectId, signal, 'suppressed')).connections,
      };
    },
    source: (ref: KnowledgeSourceRef, signal?: AbortSignal) =>
      getKnowledgeSourcePreview(ctx.db, projectId, ref, signal ? { signal } : undefined),
    background: async () => {
      if (isMockMode) return null;
      const { provider, model } = await ctx.providers.resolve('chat', { projectId });
      if (provider.id === localProviderId) return null;
      const info = await getKnowledgeMapProviderBinding(ctx.db, provider.id, model);
      if (!info) return null;
      return { ...info, allowed: info.binding === await getKnowledgeMapBackgroundConsent(ctx.db, projectId) };
    },
    setBackground: async (binding: string | null) => {
      if (binding) {
        const { provider, model } = await ctx.providers.resolve('chat', { projectId });
        const current = await getKnowledgeMapProviderBinding(ctx.db, provider.id, model);
        if (!current || current.binding !== binding) throw new Error('The map model changed.');
      }
      await setKnowledgeMapBackgroundConsent(ctx.db, projectId, binding);
      await knowledgeScheduler?.activity({ kind: 'execution-changed', projectId });
    },
    activate: async () => {
      await requireKnowledgeFeature('map');
      await activateKnowledgeMap(ctx.db, projectId);
      knowledgeScheduler?.activate(projectId);
    },
    subscribe: (listener: (revoked: boolean, statusOnly: boolean) => void) => knowledgeScheduler?.subscribe(projectId, listener),
    status: () => knowledgeScheduler?.status(projectId),
    generationStatus: (kind: KnowledgeGenerationKind) => knowledgeScheduler?.generationStatus(projectId, kind),
    cancelGeneration: (kind: KnowledgeGenerationKind) => knowledgeScheduler?.cancelGeneration(projectId, kind),
    generate: (kind: KnowledgeGenerationKind, retryEmpty?: boolean) => {
      const scheduler = knowledgeScheduler;
      if (!scheduler) return Promise.resolve();
      return scheduler.generate(projectId, kind, (signal, progress, notesProgress) => kind === 'map'
        ? scheduler.update(projectId, signal, progress, retryEmpty)
        : scheduler.foreground(() => runNotesRefresh(projectId, signal, notesProgress), signal));
    },
    notes: async (signal?: AbortSignal) => {
      await requireKnowledgeFeature('notes');
      return readSourceBasedProjectNotes(ctx.db, projectId, signal);
    },
    discuss: async (origin: KnowledgeChatOrigin) => {
      await requireKnowledgeFeature('map');
      return startKnowledgeDiscussion(ctx, { projectId, origin });
    },
    suppress: (connectionId: string, suppressed: boolean) =>
      setKnowledgeConnectionSuppressed(ctx.db, projectId, connectionId, suppressed),
  };
}

export function knowledgeMaterialFor(projectId: string, materialId: string) {
  return {
    scope: () => getKnowledgeMaterialScope(ctx.db, projectId, materialId),
    setLimit: async (page: number) => {
      const result = await setKnowledgeMaterialPageLimit(ctx.db, projectId, materialId, page);
      if (result.status === 'saved') {
        await knowledgeScheduler?.activity({ kind: 'revoked', projectId });
        await reconcileKnowledgeProject({ db: ctx.db, projectId });
      }
      return result;
    },
    saveSelection: async (selections: readonly KnowledgeMaterialSelectionInput[]) => {
      const result = await saveKnowledgeMaterialSelections(ctx.db, projectId, materialId, { kind: 'explicit', selections });
      if (result.status === 'saved') await knowledgeScheduler?.activity({ kind: 'changed', projectId });
      return result;
    },
    clear: async () => {
      const result = await replaceKnowledgeMaterialSelections(ctx.db, projectId, materialId, { kind: 'explicit', selections: [] });
      if (result.status === 'saved') {
        await knowledgeScheduler?.activity({ kind: 'revoked', projectId });
        await reconcileKnowledgeProject({ db: ctx.db, projectId });
      }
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
      readPage: async (url) => (await import('./platform/readPage')).readPage(url),
      webSearch: tavilySearch({ fetch: tauriFetch, getSecret: tauriGetSecret }),
      files: tauriFiles,
      now: () => new Date(),
      chatSystemPrompt: CHAT_SYSTEM_PROMPT,
    };
  }
  const main = isMockMode || (await import('@tauri-apps/api/window')).getCurrentWindow().label === 'main';
  knowledgeScheduler = createKnowledgeScheduler({
    main, now: () => ctx.now().getTime(),
    background: (projectId, signal) => runMapUpdate(projectId, signal, undefined, { background: true }),
    manual: async (projectId, signal, progress, retryEmpty) => {
      const result = await runMapUpdate(projectId, signal, progress, { retryEmpty: retryEmpty ?? false });
      if (!result) throw new Error('Map model unavailable.');
      return result;
    },
  });
  ctx.onKnowledgeActivity = knowledgeScheduler.activity;
  ctx.buildKnowledgeChatContext = buildChatContext;
  ctx.knowledgeChatContextEnabled = () => isKnowledgeEnabled('map');
  ctx.projectMemoryWritePrompt = PROJECT_MEMORY_WRITE_PROMPT;
  ctx.extractPdf = async (bytes, signal) => (await import('./platform/pdfReader')).extractPdf(bytes, signal);
  ctx.config = readContextConfig({ CHAT_RECENT_MESSAGES: import.meta.env.CHAT_RECENT_MESSAGES });
  if (!window.location.pathname.startsWith('/artifacts/')) {
    await recoverStreaming(ctx.db);
    await recoverPdfImports(ctx);
    if (main) knowledgeScheduler.recover(await listActivatedKnowledgeMaps(ctx.db));
    void resumeIndexQueue(ctx).catch(() => undefined);
  }
  return ctx;
}

export { memoryKeychain };
