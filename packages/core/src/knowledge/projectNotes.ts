import { estimateTokens } from '../context/tokens';
import { getProjectContext } from '../db/repos/projectsRepo';
import type { SqlDriver } from '../db/sqlDriver';
import { selectNextKnowledgeBatch, splitKnowledgeSource } from './batching';
import {
  createKnowledgeModelRun, markKnowledgeModelSourceUsed,
  registerKnowledgeModelSource, resolveKnowledgeModelSelection,
} from './modelReads';
import { assembleProjectNotes, prepareProjectNotesSection } from './notePublication';
import { checkKnowledgeScopedSourcesCurrent, countKnowledgeSources, loadKnowledgeProjectSources, type KnowledgeScopedSource } from './scopedSources';
import { knowledgeSourceRefKey } from './sourceState';
import { KnowledgeOutputLimitError } from './types';
import {
  getKnowledgeNote, getKnowledgeProjectNotesSnapshot, writeKnowledgeNote, writeKnowledgeProjectNotesSnapshot,
} from './storage';
import type {
  KnowledgeBatchSource, KnowledgeEngine, KnowledgeEngineBudgets, KnowledgeError, KnowledgeGenerateNotesInput,
  KnowledgeModelCompletion, KnowledgeNote, KnowledgeNotesEngineContext, KnowledgeNotesPlanItem,
  KnowledgeNotesSectionDraft, KnowledgeNotesSectionInput, KnowledgeScope,
} from './types';

const scope = { kind: 'project' } as const satisfies KnowledgeScope;
const maxPortions = 48;
const sourcesChanged = 'Project notes inputs changed.';
const overBudget = 'Project notes exceed the configured model input budget.';

export type KnowledgeGenerateNotesFunction = KnowledgeEngine['generateNotes'];
export type KnowledgeNoteStatus = 'missing' | 'stale' | 'fresh';

export type KnowledgeNotesReadResult =
  | Readonly<{ status: 'missing'; scope: KnowledgeScope }>
  | Readonly<{
      status: 'stale';
      scope: KnowledgeScope;
      note?: KnowledgeNote;
      staleSectionIds: readonly string[];
      reason?: 'new-discussions' | 'updated-material';
    }>
  | Readonly<{ status: 'fresh'; scope: KnowledgeScope; note: KnowledgeNote }>;

export type KnowledgeNotesRefreshInput = Readonly<{
  db: SqlDriver;
  engine: KnowledgeGenerateNotesFunction;
  complete: KnowledgeModelCompletion;
  budgets: KnowledgeEngineBudgets;
  projectId: string;
  signal?: AbortSignal;
  now?: string;
  canPublish?: (db: SqlDriver) => Promise<boolean>;
  onProgress?: (progress: KnowledgeNotesProgress) => void;
}>;

export type KnowledgeNotesProgress =
  | Readonly<{ stage: 'reading' }>
  | Readonly<{ stage: 'planning'; chats: number; materials: number }>
  | Readonly<{ stage: 'writing'; chats: number; materials: number; section: number; total: number;
      completed?: Pick<KnowledgeNotesSectionDraft, 'key' | 'title' | 'markdown'> }>;

export type KnowledgeNotesRefreshResult =
  | Readonly<{ status: 'refreshed'; scope: KnowledgeScope; note: KnowledgeNote }>
  | Readonly<{ status: 'error'; error: KnowledgeError }>;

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
    const size = estimateTokens(JSON.stringify(source.text)) + 125;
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

function splitNotesSources(sources: readonly KnowledgeScopedSource[]):
  readonly [readonly KnowledgeScopedSource[], readonly KnowledgeScopedSource[]] | null {
  const first = sources[0];
  if (!first) return null;
  if (sources.length === 1) {
    const split = splitKnowledgeSource(first);
    return split ? [[split[0]], [split[1]]] : null;
  }
  const middle = Math.floor(sources.length / 2);
  return [sources.slice(0, middle), sources.slice(middle)];
}

type TopicEvidence = Readonly<{ sources: readonly KnowledgeBatchSource[]; focus?: string }>;
type PlannedTopic = Readonly<{ item: KnowledgeNotesPlanItem; portions: readonly TopicEvidence[] }>;
type WritingSection = Readonly<{ item: KnowledgeNotesSectionInput; sources: readonly KnowledgeBatchSource[] }>;

function outlineItem({ key, title, objective }: KnowledgeNotesSectionInput) {
  return { key, title, ...(objective ? { objective } : {}) };
}

function nextWritingPart(baseKey: string, keys: Set<string>, first: number) {
  let number = first;
  let key = `${baseKey.slice(0, 49)}-part-${number}`;
  while (keys.has(key)) {
    number += 1;
    key = `${baseKey.slice(0, 49)}-part-${number}`;
  }
  keys.add(key);
  return { key, number };
}

function expandWritingSections(planned: ReadonlyMap<string, PlannedTopic>, budget: number): WritingSection[] {
  const keys = new Set(planned.keys());
  const sections: WritingSection[] = [];
  for (const { item, portions } of planned.values()) {
    const { sourceHandles: _sourceHandles, afterKey: _afterKey, focus: _focus, ...writerItem } = item;
    const groups: { sources: KnowledgeBatchSource[]; focus?: string }[] = [];
    let cost = 0;
    for (const { sources, focus } of portions) {
      for (const source of sources) {
        // Reserve budget for the prompt, outline, and source trust tags.
        const size = estimateTokens(JSON.stringify(source)) + 15;
        if (size > budget) throw new Error(overBudget);
        if (!groups.length || cost + size > budget) {
          groups.push({ sources: [], focus });
          cost = 0;
        }
        groups.at(-1)?.sources.push(source);
        cost += size;
      }
    }
    if (groups.length === 1 && groups[0]) {
      sections.push({ item: writerItem, sources: groups[0].sources });
      continue;
    }
    for (const [index, { sources, focus }] of groups.entries()) {
      if (sections.length >= maxPortions) throw new Error(overBudget);
      const { key } = index === 0 ? item : nextWritingPart(item.key, keys, index + 1);
      const subtitle = focus ? `${focus} (${index + 1})` : `Part ${index + 1}`;
      const title = `${item.title.slice(0, 157 - subtitle.length)} — ${subtitle}`;
      sections.push({ item: { ...writerItem, key, title, ...(focus ? { focus } : {}) }, sources });
    }
  }
  if (sections.length > maxPortions) throw new Error(overBudget);
  return sections;
}

/** Return a publication only when the recorded evidence is still authorized. */
export async function readSourceBasedProjectNotes(
  db: SqlDriver, projectId: string, signal?: AbortSignal,
): Promise<KnowledgeNotesReadResult> {
  return db.transaction(async (tx) => {
    signal?.throwIfAborted();
    const snapshot = await getKnowledgeProjectNotesSnapshot(tx, projectId);
    const note = await getKnowledgeNote(tx, projectId, scope);
    if (!note) return { status: 'missing', scope };
    if (!snapshot) return { status: 'missing', scope };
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

async function readProjectObjective(db: SqlDriver, projectId: string): Promise<string | null> {
  const project = await getProjectContext(db, projectId);
  if (!project || project.archived) return null;
  return project.contextEnabled ? project.instructions.slice(0, 800) : '';
}

/** Generate from the eligible source snapshot. The graph stays outside the input and final commit. */
export async function refreshSourceBasedProjectNotes(
  input: KnowledgeNotesRefreshInput,
): Promise<KnowledgeNotesRefreshResult> {
  const { db, projectId, budgets, signal } = input;
  const generate = input.engine;
  try {
    input.onProgress?.({ stage: 'reading' });
    const snapshot = await db.transaction(async (tx) => {
      const objective = await readProjectObjective(tx, projectId);
      if (objective === null) return null;
      const previous = await getKnowledgeNote(tx, projectId, scope);
      const { sources, policies } = await loadKnowledgeProjectSources(tx, projectId, { signal });
      return { previous, sources, policies, objective };
    });
    if (!snapshot?.sources.length) return fail('source-unavailable', 'No eligible project sources.', false);
    const availableTokens = Math.floor(budgets.inputTokens * 0.62) - 1500;
    if (availableTokens < 240) return fail('unavailable', overBudget, false);
    const portions = [...groupSources(snapshot.sources, availableTokens)];
    const refs = snapshot.sources.map(({ ref }) => ref);
    const run = createKnowledgeModelRun();
    const streamIds = new Map<string, string>();
    const scopedByHandle = new Map<string, KnowledgeScopedSource>();
    const presentSource = (source: KnowledgeScopedSource): KnowledgeBatchSource => {
      const handle = registerKnowledgeModelSource(run, source);
      scopedByHandle.set(handle, source);
      markKnowledgeModelSourceUsed(run, source.ref);
      const streamKey = streamIds.get(source.streamKey) ?? `d${streamIds.size + 1}`;
      streamIds.set(source.streamKey, streamKey);
      return {
        handle, text: source.text, role: source.role, usage: 'new', streamKey,
        ...('createdAt' in source ? { createdAt: source.createdAt } : {}),
      };
    };
    const current = async (tx: SqlDriver) => (!input.canPublish || await input.canPublish(tx)) &&
      (await readProjectObjective(tx, projectId)) === snapshot.objective &&
      checkKnowledgeScopedSourcesCurrent(tx, projectId, refs, snapshot.policies, { signal });
    const context: KnowledgeNotesEngineContext = {
      budgets, ...(signal ? { signal } : {}),
      complete: async (request) => {
        signal?.throwIfAborted();
        if (!(await db.transaction(current))) throw new Error(sourcesChanged);
        return input.complete(request);
      },
    };
    const document = { objective: snapshot.objective };
    const drafts: KnowledgeNotesSectionDraft[] = [];
    const invoke = async (call: KnowledgeGenerateNotesInput) => {
      signal?.throwIfAborted();
      return generate(context, call);
    };
    const counts = countKnowledgeSources(snapshot.sources);
    input.onProgress?.({ stage: 'planning', ...counts });
    let planned = new Map<string, PlannedTopic>();
    for (let index = 0; index < portions.length;) {
      const portion = portions[index]!;
      const sources = portion.map(presentSource);
      const result = await invoke({
        mode: 'plan', sources,
        document: { ...document, outline: [...planned.values()].map(({ item }) => outlineItem(item)) },
      }).catch((error: Error) => {
        if (!(error instanceof KnowledgeOutputLimitError) || portions.length >= maxPortions) throw error;
        const parts = splitNotesSources(portion);
        if (!parts) throw error;
        portions.splice(index, 1, ...parts);
        return null;
      });
      if (!result) continue;
      if (result.mode !== 'plan') return fail('invalid-output', 'Incomplete project notes plan.');
      for (const item of result.items) {
        const selected = new Set(item.sourceHandles);
        const evidence = sources.filter(({ handle }) => selected.has(handle));
        if (!evidence.length || evidence.length !== selected.size) return fail('invalid-output', 'The project plan names unavailable sources.');
        const previous = planned.get(item.key);
        const knownHandles = new Set(previous?.portions.flatMap(({ sources }) => sources.map(({ handle }) => handle)));
        const additions = evidence.filter(({ handle }) => !knownHandles.has(handle));
        const portions = previous?.portions ?? [];
        planned.set(item.key, {
          item: { ...item, objective: item.objective ?? previous?.item.objective },
          portions: [...portions, { sources: additions, focus: item.focus }],
        });
      }
      const ordered = [...planned];
      for (const { key, afterKey } of result.items) {
        if (afterKey === undefined || afterKey === key) continue;
        const index = ordered.findIndex(([entryKey]) => entryKey === key);
        const current = ordered[index];
        if (!current) continue;
        if (afterKey !== null && !planned.has(afterKey)) return fail('invalid-output', 'The project plan names an unavailable section.');
        ordered.splice(index, 1);
        const target = afterKey === null ? -1 : ordered.findIndex(([entryKey]) => entryKey === afterKey);
        ordered.splice(target + 1, 0, current);
      }
      planned = new Map(ordered);
      if (planned.size > maxPortions) return fail('unavailable', overBudget, false);
      index += 1;
    }
    const sections = expandWritingSections(planned, availableTokens);
    const sectionKeys = new Set(sections.map(({ item }) => item.key));
    for (let index = 0; index < sections.length;) {
      const { item, sources } = sections[index]!;
      const outline = sections.map((section) => outlineItem(section.item));
      input.onProgress?.({ stage: 'writing', ...counts, section: index + 1, total: sections.length });
      const result = await invoke({ mode: 'section', item, sources, document: { ...document, outline } }).catch((error: Error) => {
        if (!(error instanceof KnowledgeOutputLimitError) || sections.length >= maxPortions) throw error;
        const scoped = sources.map(({ handle }) => scopedByHandle.get(handle));
        if (scoped.some((source) => source === undefined)) throw error;
        const parts = splitNotesSources(scoped.filter((source) => source !== undefined));
        if (!parts) throw error;
        const [first, second] = parts;
        const { key, number } = nextWritingPart(item.key, sectionKeys, 2);
        sections.splice(index, 1,
          { item, sources: first.map(presentSource) },
          { item: { ...item, key, title: `${item.title.slice(0, 149)} (${number})` }, sources: second.map(presentSource) },
        );
        return null;
      });
      if (!result) continue;
      if (result.mode !== 'section' || result.section.key !== item.key || result.section.title !== item.title) {
        return fail('invalid-output', 'Invalid project notes section.');
      }
      const permitted = new Set(sources.map(({ handle }) => handle));
      const citations = Object.values(result.section.citations);
      if (!citations.length || citations.some(({ handle }) => !permitted.has(handle))) {
        return fail('invalid-output', 'Project notes have missing or unavailable citations.');
      }
      drafts.push(result.section);
      if (input.onProgress) {
        signal?.throwIfAborted();
        if (!(await db.transaction(current))) return fail('conflict', sourcesChanged);
        const { key, title } = result.section;
        const { markdown } = prepareProjectNotesSection(result.section,
          (selection) => resolveKnowledgeModelSelection(run, selection),
          (sectionKey) => sectionKeys.has(sectionKey) ? sectionKey : undefined);
        input.onProgress({ stage: 'writing', ...counts, section: index + 1, total: sections.length, completed: { key, title, markdown } });
      }
      index += 1;
    }
    const note = assembleProjectNotes(drafts, snapshot.previous, input.now ?? new Date().toISOString(),
      (selection) => resolveKnowledgeModelSelection(run, selection));
    const committed = await db.transaction(async (tx) => {
      const previous = await getKnowledgeNote(tx, projectId, scope);
      if (previous?.revision !== snapshot.previous?.revision || !(await current(tx))) return false;
      signal?.throwIfAborted();
      await writeKnowledgeNote(tx, projectId, note);
      await writeKnowledgeProjectNotesSnapshot(tx, projectId, note.revision, refs);
      return true;
    });
    return committed ? { status: 'refreshed', scope, note } : fail('conflict', sourcesChanged);
  } catch (error) {
    if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) return fail('cancelled', 'Project notes update was cancelled.');
    if (error instanceof Error && error.message === sourcesChanged) return fail('conflict', sourcesChanged);
    if (error instanceof KnowledgeOutputLimitError) return fail('output-limit', error.message, false);
    if (error instanceof Error && [overBudget, 'Knowledge notes input exceeds token budget.'].includes(error.message)) {
      return fail('unavailable', overBudget, false);
    }
    if (error instanceof Error && error.message === 'Invalid knowledge notes.') return fail('invalid-output', error.message);
    return fail('unavailable', 'Project notes are unavailable.');
  }
}
