import {
  complete,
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
  getKnowledgeNotes,
  hasBookConversations,
  readSourceBasedProjectNotes,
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
  type KnowledgeChatOrigin,
  type KnowledgeMapUpdateInput,
  type KnowledgeMapUpdateResult,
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
import { localInferenceAvailable, localInferenceProvider, localProviderId } from './platform/localInference';
import { useStreaming } from './stores/streaming';
import { APP_ID } from './brand';
import { systemLocale } from './i18n';
import { CHAT_SYSTEM_PROMPT, buildMap, buildChatContext, generateNotes } from 'virtual:abrys/vertical';

import { createKnowledgeScheduler, type KnowledgeScheduler } from './knowledgeScheduler';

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
  if (role === 'chat') await knowledgeScheduler?.activity({ kind: 'revoked', projectId });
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

async function knowledgeGeneration(projectId: string, signal: AbortSignal, background = false) {
  if (background && !isMockMode) await ctx.providers.reload();
  const { provider, model, caps } = await ctx.providers.resolve('chat', { projectId });
  const remote = background && !isMockMode && provider.id !== localProviderId;
  const consent = remote ? await getKnowledgeMapProviderBinding(ctx.db, provider.id, model) : null;
  if (remote && (!consent || consent.binding !== await getKnowledgeMapBackgroundConsent(ctx.db, projectId))) return null;
  const outputTokens = Math.max(1, Math.min(4096, caps.maxOutputTokens, Math.floor(caps.contextWindow / 4)));
  return {
    budgets: { inputTokens: caps.contextWindow - outputTokens, outputTokens, maxReadCalls: 24, maxReadTextChars: 24000 },
    complete: async ({ system, input, maxOutputTokens }: Parameters<KnowledgeMapUpdateInput['complete']>[0]) => {
      if (import.meta.env.VITE_MOCK === '1') {
        signal.throwIfAborted();
        const { mockKnowledgeCompletion } = await import('./platform/mockKnowledgeCompletion');
        return mockKnowledgeCompletion({ system, input, maxOutputTokens });
      }
      if (background) {
        const current = await ctx.providers.resolve('chat', { projectId });
        if (current.provider !== provider || model !== current.model) throw new DOMException('Aborted', 'AbortError');
        if (remote) {
          const binding = await getKnowledgeMapProviderBinding(ctx.db, current.provider.id, current.model);
          if (!binding || binding.binding !== consent?.binding || binding.binding !== await getKnowledgeMapBackgroundConsent(ctx.db, projectId)) {
            throw new DOMException('Aborted', 'AbortError');
          }
        }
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

async function runMapUpdate(
  projectId: string,
  signal: AbortSignal,
  onProgress: KnowledgeMapUpdateInput['onProgress'],
  background = false,
): Promise<KnowledgeMapUpdateResult | null> {
  const owner = ulid();
  const now = () => ctx.now().getTime();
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
      ownsRun: (db) => ownsKnowledgeMap(db, projectId, owner, now()),
      complete: (request) => { linked.throwIfAborted(); return generation.complete(request); },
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

export function knowledgeFor(projectId: string) {
  return {
    project: () => getProject(ctx.db, projectId),
    sourceChats: () => projectChats(projectId),
    incompleteBookCoverage: () => hasBookConversations(ctx.db, projectId),
    sourceMaterials: () => materialsFor(projectId).list(),
    graph: async (signal: AbortSignal) => ({
      ...await loadVisibleGraph(ctx.db, projectId, signal, 'active', false),
      suppressed: (await loadVisibleGraph(ctx.db, projectId, signal, 'suppressed', false)).connections,
    }),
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
      await knowledgeScheduler?.activity({ kind: 'revoked', projectId });
    },
    activate: async () => {
      await activateKnowledgeMap(ctx.db, projectId);
      knowledgeScheduler?.activate(projectId);
    },
    subscribe: (listener: (revoked: boolean) => void) => knowledgeScheduler?.subscribe(projectId, listener),
    status: () => knowledgeScheduler?.status(projectId),
    update: async (signal: AbortSignal, onProgress: KnowledgeMapUpdateInput['onProgress']) =>
      knowledgeScheduler?.update(projectId, signal, onProgress) ?? runMapUpdate(projectId, signal, onProgress),
    notes: async (scope: KnowledgeScope, signal?: AbortSignal) => {
      if (scope.kind === 'project') {
        const sourceBased = await readSourceBasedProjectNotes(ctx.db, projectId, signal);
        if (sourceBased) return sourceBased;
      }
      return getKnowledgeNotes(ctx.db, projectId, scope, signal ? { signal } : undefined);
    },
    refreshNotes: (signal: AbortSignal) => {
      const refresh = async () => {
        const generation = await knowledgeGeneration(projectId, signal);
        if (!generation) throw new Error('Notes model unavailable.');
        return refreshSourceBasedProjectNotes({
          db: ctx.db, projectId, engine: generateNotes, signal, now: ctx.now().toISOString(), ...generation,
        });
      };
      return knowledgeScheduler?.foreground(refresh, signal) ?? refresh();
    },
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
      webSearch: tavilySearch({ fetch: tauriFetch, getSecret: tauriGetSecret }),
      files: tauriFiles,
      now: () => new Date(),
      chatSystemPrompt: CHAT_SYSTEM_PROMPT,
    };
  }
  const main = isMockMode || (await import('@tauri-apps/api/window')).getCurrentWindow().label === 'main';
  knowledgeScheduler = createKnowledgeScheduler({
    main, now: () => ctx.now().getTime(),
    background: (projectId, signal) => runMapUpdate(projectId, signal, undefined, true),
    manual: async (projectId, signal, progress) => {
      const result = await runMapUpdate(projectId, signal, progress);
      if (!result) throw new Error('Map model unavailable.');
      return result;
    },
  });
  ctx.onKnowledgeActivity = knowledgeScheduler.activity;
  ctx.buildKnowledgeChatContext = buildChatContext;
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
