import { estimateTokens } from '../context/tokens';
import { getProject, getProjectContext } from '../db/repos/projectsRepo';
import type { SqlDriver } from '../db/sqlDriver';
import { ulid } from '../domain/ulid';
import { selectNextKnowledgeBatch } from './batching';
import type { KnowledgeNotesReadResult, KnowledgeNotesRefreshInput, KnowledgeNotesRefreshResult } from './knowledgeNotes';
import {
  buildKnowledgeModelReads, createKnowledgeModelRun, markKnowledgeModelSourceUsed,
  registerKnowledgeModelSource, resolveKnowledgeModelSelection,
} from './modelReads';
import { publishKnowledgeNote } from './notePlan';
import { checkKnowledgeScopedSourcesCurrent, knowledgePolicyRevisions, loadKnowledgeProjectSources, type KnowledgeScopedSource } from './scopedSources';
import { knowledgeSourceRefKey } from './sourceState';
import {
  getKnowledgeNote, getKnowledgeProjectNotesSnapshot, writeKnowledgeNote, writeKnowledgeNoteEvidence, writeKnowledgeProjectNotesSnapshot,
} from './storage';
import type {
  KnowledgeBatchSource, KnowledgeEngineContext, KnowledgeError, KnowledgeGenerateNotesInput, KnowledgeNotesPlanItem,
  KnowledgeNotesSectionDraft, KnowledgeScope,
} from './types';

const scope = { kind: 'project' } as const satisfies KnowledgeScope;
const maxPortions = 48;
const sourcesChanged = 'Project notes inputs changed.';
const overBudget = 'Project notes exceed the configured model input budget.';

function fail(code: KnowledgeError['code'], message: string, retryable = true): KnowledgeNotesRefreshResult {
  return { status: 'error', error: { code, message, retryable } };
}

function groupSources(
  sources: readonly KnowledgeScopedSource[],
  tokens: number,
): readonly (readonly KnowledgeScopedSource[])[] {
  const portions: KnowledgeScopedSource[][] = [];
  let portion: KnowledgeScopedSource[] = [];
  let cost = 0;
  const flush = () => {
    if (portion.length) portions.push(portion);
    portion = [];
    cost = 0;
  };
  for (const source of sources) {
    const size = estimateTokens(JSON.stringify(source.text)) + 70;
    if (size > tokens) {
      flush();
      let versions: Readonly<Record<string, string>> = {};
      while (versions[source.sourceKey] !== source.ref.version) {
        const batch = selectNextKnowledgeBatch({
          sources: [source], checkpoints: { [source.streamKey]: versions },
          textBudgetTokens: Math.max(1, Math.floor((tokens - 100) / 2)),
        });
        if (!batch || portions.length >= maxPortions) throw new Error(overBudget);
        const item = batch.items.find(({ usage }) => usage === 'new');
        if (!item) throw new Error(overBudget);
        const { text, ref } = item;
        if (ref.kind === 'message' && source.ref.kind === 'message' && source.role !== 'material') {
          portions.push([{ ref, text, role: source.role, sourceKey: source.sourceKey, streamKey: source.streamKey,
            createdAt: source.createdAt, sequence: source.sequence }]);
        } else if (ref.kind === 'passage') {
          portions.push([{ ref, text, role: 'material', sourceKey: source.sourceKey, streamKey: source.streamKey, page: ref.page }]);
        }
        versions = batch.nextSourceVersions;
      }
    } else {
      if (cost + size > tokens) flush();
      portion.push(source);
      cost += size;
    }
  }
  flush();
  if (portions.length > maxPortions) throw new Error(overBudget);
  return portions;
}

/** Return null only for a legacy project publication. */
export async function readSourceBasedProjectNotes(
  db: SqlDriver, projectId: string, signal?: AbortSignal,
): Promise<KnowledgeNotesReadResult | null> {
  return db.transaction(async (tx) => {
    signal?.throwIfAborted();
    const snapshot = await getKnowledgeProjectNotesSnapshot(tx, projectId);
    const note = await getKnowledgeNote(tx, projectId, scope);
    if (!note) return { status: 'missing', scope };
    if (!snapshot) return null;
    const { sources } = await loadKnowledgeProjectSources(tx, projectId, { signal });
    const recorded = new Set(snapshot.refs.map(knowledgeSourceRefKey));
    const current = new Set(sources.map(({ ref }) => knowledgeSourceRefKey(ref)));
    const lostInput = [...recorded].some((key) => !current.has(key));
    if (lostInput || note.revision !== snapshot.publicationRevision) {
      return { status: 'stale', scope, staleSectionIds: note.sections.map(({ id }) => id), reason: 'updated-material' };
    }
    const unseen = sources.filter(({ ref }) => !recorded.has(knowledgeSourceRefKey(ref)));
    if (!unseen.length) return { status: 'fresh', scope, note };
    return {
      status: 'stale', scope, note, staleSectionIds: [],
      reason: unseen.some(({ ref }) => ref.kind === 'passage') ? 'updated-material' : 'new-discussions',
    };
  });
}

/** Generate from the eligible source snapshot. The graph stays outside the input and final commit. */
export async function refreshSourceBasedProjectNotes(
  input: Omit<KnowledgeNotesRefreshInput, 'scope'>,
): Promise<KnowledgeNotesRefreshResult> {
  const { db, projectId, budgets, signal } = input;
  const generate = typeof input.engine === 'function' ? input.engine : input.engine.generateNotes;
  try {
    const snapshot = await db.transaction(async (tx) => {
      if (!(await getProject(tx, projectId))) return null;
      const previous = await getKnowledgeNote(tx, projectId, scope);
      const projectContext = await getProjectContext(tx, projectId);
      const { sources, policies } = await loadKnowledgeProjectSources(tx, projectId, { signal });
      return { previous, sources, policies, objective: projectContext?.contextEnabled ? projectContext.instructions.slice(0, 1000) : '' };
    });
    if (!snapshot?.sources.length) return fail('source-unavailable', 'No eligible project sources.', false);
    const availableTokens = Math.floor(budgets.inputTokens * 0.62) - 1500;
    if (availableTokens < 240) return fail('unavailable', overBudget, false);
    const portions = groupSources(snapshot.sources, availableTokens);
    const refs = snapshot.sources.map(({ ref }) => ref);
    const run = createKnowledgeModelRun();
    const streamIds = new Map<string, string>();
    const batches = portions.map((portion) => portion.map((source): KnowledgeBatchSource => {
      const handle = registerKnowledgeModelSource(run, source);
      markKnowledgeModelSourceUsed(run, source.ref);
      const streamKey = streamIds.get(source.streamKey) ?? `d${streamIds.size + 1}`;
      streamIds.set(source.streamKey, streamKey);
      return {
        handle, text: source.text, role: source.role, usage: 'new', streamKey,
        ...('createdAt' in source ? { createdAt: source.createdAt } : {}),
      };
    }));
    const current = (tx: SqlDriver) => checkKnowledgeScopedSourcesCurrent(tx, projectId, refs, snapshot.policies, { signal });
    const context: KnowledgeEngineContext = {
      budgets, ...(signal ? { signal } : {}),
      reads: buildKnowledgeModelReads({ db, projectId, budgets, signal, run, snapshot: { cards: [], connections: [] } }),
      complete: async (request) => {
        signal?.throwIfAborted();
        if (!(await db.transaction(current))) throw new Error(sourcesChanged);
        return input.complete(request);
      },
    };
    const document = { objective: snapshot.objective };
    const draftSources = new Map<string, ReadonlySet<string>>();
    const drafts: KnowledgeNotesSectionDraft[] = [];
    const items: KnowledgeNotesPlanItem[] = [];
    const invoke = async (call: KnowledgeGenerateNotesInput) => {
      signal?.throwIfAborted();
      return generate(context, call);
    };
    const first = batches[0];
    if (batches.length === 1 && first) {
      const result = await invoke({ mode: 'complete', scope, sources: first, cardIds: [], connectionIds: [], document });
      if (result.mode !== 'complete') return fail('invalid-output', 'Unexpected project notes result.');
      for (const draft of result.sections) {
        items.push({ key: draft.key, title: draft.title, cardIds: [], connectionIds: [] });
        drafts.push(draft);
        draftSources.set(draft.key, new Set(first.map(({ handle }) => handle)));
      }
    } else {
      const planned = new Map<string, { item: KnowledgeNotesPlanItem; sources: KnowledgeBatchSource[] }>();
      for (const sources of batches) {
        const result = await invoke({
          mode: 'plan', scope, sources, cardIds: [], connectionIds: [],
          document: { ...document, outline: [...planned.values()].map(({ item }) => ({ key: item.key, title: item.title })) },
        });
        if (result.mode !== 'plan') return fail('invalid-output', 'Incomplete project notes plan.');
        for (const { sourceHandles, ...item } of result.items) {
          const selected = new Set(sourceHandles);
          const evidence = sources.filter(({ handle }) => selected.has(handle));
          if (!evidence.length || evidence.length !== selected.size) return fail('invalid-output', 'The project plan names unavailable sources.');
          const title = item.title.trim().toLowerCase();
          const previous = planned.get(title);
          if (previous) {
            const handles = new Set(previous.sources.map(({ handle }) => handle));
            previous.sources.push(...evidence.filter(({ handle }) => !handles.has(handle)));
          } else {
            const entry = { ...item, key: `topic-${planned.size + 1}` };
            planned.set(title, { item: entry, sources: evidence });
          }
        }
      }
      if (planned.size > maxPortions) return fail('unavailable', overBudget, false);
      items.push(...[...planned.values()].map(({ item }) => item));
      const outline = items.map(({ key, title }) => ({ key, title }));
      for (const { item, sources } of planned.values()) {
        const result = await invoke({ mode: 'section', scope, item, sources, cardIds: [], connectionIds: [], document: { ...document, outline } });
        if (result.mode !== 'section' || result.section.key !== item.key) return fail('invalid-output', 'Invalid project notes section.');
        drafts.push(result.section);
        draftSources.set(item.key, new Set(sources.map(({ handle }) => handle)));
      }
    }
    if (!drafts.length || drafts.some((draft) => !Object.keys(draft.citations).length ||
      Object.values(draft.citations).some(({ handle }) => !draftSources.get(draft.key)?.has(handle)))) {
      return fail('invalid-output', 'Project notes have missing or unavailable citations.');
    }
    const published = publishKnowledgeNote({
      sourceBased: true, scope, cards: {}, connections: {}, previous: snapshot.previous, items, drafts,
      newSectionIds: items.map(() => ulid()), generatedAt: input.now ?? new Date().toISOString(),
      resolveSource: (selection) => resolveKnowledgeModelSelection(run, selection),
    });
    if (published.status !== 'ok') return { status: 'error', error: published.error };
    const committed = await db.transaction(async (tx) => {
      const previous = await getKnowledgeNote(tx, projectId, scope);
      if (previous?.revision !== snapshot.previous?.revision || !(await current(tx))) return false;
      signal?.throwIfAborted();
      const policyRevisions = knowledgePolicyRevisions(snapshot.policies);
      await writeKnowledgeNote(tx, projectId, published.note);
      await writeKnowledgeNoteEvidence(tx, projectId, scope, {
        sections: Object.fromEntries(published.note.sections.map(({ id }) => [id, { refs, policyRevisions }])),
      });
      await writeKnowledgeProjectNotesSnapshot(tx, projectId, published.note.revision, refs);
      return true;
    });
    return committed ? { status: 'refreshed', scope, note: published.note } : fail('conflict', sourcesChanged);
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) return fail('cancelled', 'Project notes update was cancelled.');
    if (error instanceof Error && error.message === sourcesChanged) return fail('conflict', sourcesChanged);
    if (error instanceof Error && [overBudget, 'Knowledge notes input exceeds token budget.'].includes(error.message)) {
      return fail('unavailable', overBudget, false);
    }
    if (error instanceof Error && error.message === 'Invalid knowledge notes.') return fail('invalid-output', error.message);
    return fail('unavailable', 'Project notes are unavailable.');
  }
}
