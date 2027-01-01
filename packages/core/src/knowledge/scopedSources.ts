import { getKnowledgeStreamCheckpoint, listKnowledgeGraphEvidence } from './storage';
import type { SqlDriver } from '../db/sqlDriver';
import {
  buildKnowledgeMaterialReadPolicy,
} from './materialScope';
import {
  listAuthorizedKnowledgePassages,
  resolveKnowledgePassage,
  type KnowledgeMaterialReadPolicy,
  type KnowledgePassageSource,
} from './materialSources';
import { listChatKnowledgeSources, resolveKnowledgeMessage, type KnowledgeSource, type KnowledgeSourceOptions } from './sources';
import { hasBookConversations, listAuthorizedDocumentMessages, resolveAuthorizedDocumentMessage } from './documentSources';
import { classifyKnowledgeMessageRefs, knowledgeSourceRefKey, type KnowledgeClassifiedSourceRef } from './sourceState';
import { listKnowledgeMaterialScopeStates } from './storage';
import type { KnowledgeSourceRef } from './types';

/**
 * Shared scoped source resolver for Knowledge V1, task T19b.
 *
 * One resolver handles message and passage locators.
 * A passage resolves only through the T19a stored
 * policy for its material in the bound project. The
 * policy build rechecks the page limit, the current
 * page fingerprint, and the exact span and text. It
 * reads only pages named by stored selections within
 * the limit. An unselected or above-limit page is
 * never read.
 *
 * A commit recheck rebuilds every snapshot policy and
 * compares its revision and spans with the snapshot.
 * It then resolves every opened source again. Any
 * narrowing, replacement, or page change rejects the
 * in-flight result.
 */

export type KnowledgeScopedMaterialPolicy = Readonly<{
  materialId: string;
  policyRevision: number;
  policy: KnowledgeMaterialReadPolicy;
}>;

export type KnowledgeScopedSource = KnowledgeSource | KnowledgePassageSource;

function throwIfAborted(signal: AbortSignal | undefined): void {
  signal?.throwIfAborted();
}

function policiesEqual(left: KnowledgeMaterialReadPolicy, right: KnowledgeMaterialReadPolicy): boolean {
  if (left.materials.length !== right.materials.length) return false;
  return left.materials.every((entry, index) => {
    const other = right.materials[index]!;
    if (entry.materialId !== other.materialId || entry.maxPage !== other.maxPage) return false;
    if (entry.spans.length !== other.spans.length) return false;
    return entry.spans.every((span, spanIndex) => {
      const otherSpan = other.spans[spanIndex]!;
      return span.kind === otherSpan.kind
        && span.version === otherSpan.version
        && span.page === otherSpan.page
        && span.span.start === otherSpan.span.start
        && span.span.end === otherSpan.span.end;
    });
  });
}

/** Dedupe refs by exact locator key, keeping first occurrence order. */
export function dedupeKnowledgeSourceRefs(refs: Iterable<KnowledgeSourceRef>): KnowledgeSourceRef[] {
  const seen = new Set<string>();
  const deduped: KnowledgeSourceRef[] = [];
  for (const ref of refs) {
    const key = knowledgeSourceRefKey(ref);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(ref);
  }
  return deduped;
}

/** Map each snapshot material policy to its policy revision. */
export function knowledgePolicyRevisions(
  policies: readonly KnowledgeScopedMaterialPolicy[],
): Record<string, number> {
  const revisions: Record<string, number> = {};
  for (const entry of policies) revisions[entry.materialId] = entry.policyRevision;
  return revisions;
}

/**
 * Load one built stored policy per material that has a
 * saved scope. Materials whose stored selections no
 * longer verify are omitted. This reads only pages
 * within each limit.
 */
export async function loadKnowledgeMaterialPolicies(
  db: SqlDriver,
  projectId: string,
  options?: KnowledgeSourceOptions,
): Promise<readonly KnowledgeScopedMaterialPolicy[]> {
  const signal = options?.signal;
  throwIfAborted(signal);
  const scopes = await listKnowledgeMaterialScopeStates(db, projectId);
  throwIfAborted(signal);
  const policies: KnowledgeScopedMaterialPolicy[] = [];
  for (const scope of scopes) {
    const built = await buildKnowledgeMaterialReadPolicy(db, projectId, scope.materialId, { kind: 'stored' }, { signal });
    throwIfAborted(signal);
    if (built.status !== 'built') continue;
    policies.push({ materialId: scope.materialId, policyRevision: built.policyRevision, policy: built.policy });
  }
  return policies;
}

/**
 * Load built policies and their authorized passages.
 * Each passage uses a current page fingerprint. Pages
 * above the limit or without a selection are unread.
 */
export async function loadKnowledgeAuthorizedPassages(
  db: SqlDriver,
  projectId: string,
  options?: KnowledgeSourceOptions,
): Promise<Readonly<{ policies: readonly KnowledgeScopedMaterialPolicy[]; passages: readonly KnowledgePassageSource[] }>> {
  const policies = await loadKnowledgeMaterialPolicies(db, projectId, options);
  const passages: KnowledgePassageSource[] = [];
  for (const entry of policies) {
    passages.push(...await listAuthorizedKnowledgePassages(db, projectId, entry.policy, options));
  }
  return { policies, passages };
}

/** Read the eligible project sources without consulting the graph. */
export async function loadKnowledgeProjectSources(
  db: SqlDriver,
  projectId: string,
  options?: KnowledgeSourceOptions,
): Promise<Readonly<{
  sources: readonly KnowledgeScopedSource[];
  policies: readonly KnowledgeScopedMaterialPolicy[];
  incompleteBookCoverage: boolean;
}>> {
  const chat = await listChatKnowledgeSources(db, projectId, options);
  const { passages, policies } = await loadKnowledgeAuthorizedPassages(db, projectId, options);
  const document = await listAuthorizedDocumentMessages(db, projectId, options);
  const distinct = new Map<string, KnowledgeScopedSource>();
  for (const source of [...chat, ...document, ...passages]) {
    const key = knowledgeSourceRefKey(source.ref);
    if (!distinct.has(key)) distinct.set(key, source);
  }
  return { sources: [...distinct.values()], policies, incompleteBookCoverage: await hasBookConversations(db, projectId) };
}

export async function classifyKnowledgeScopedMessageRefs(
  db: SqlDriver,
  projectId: string,
  refs: readonly KnowledgeSourceRef[],
  options?: KnowledgeSourceOptions,
): Promise<readonly KnowledgeClassifiedSourceRef[]> {
  const messages = dedupeKnowledgeSourceRefs(refs).filter((ref) => ref.kind === 'message');
  const regular = await classifyKnowledgeMessageRefs(db, projectId, messages.filter((ref) => !ref.documentMaterialId), options);
  const documents: KnowledgeClassifiedSourceRef[] = [];
  for (const ref of messages) {
    if (!ref.documentMaterialId) continue;
    const resolved = await resolveAuthorizedDocumentMessage(db, projectId, ref, options);
    documents.push(resolved ? { ref, status: 'current', reason: 'current' } : { ref, status: 'unavailable', reason: 'missing' });
  }
  return [...regular, ...documents];
}

/**
 * Classify distinct passage locators in one project.
 * A passage is current only when the typed scoped
 * resolver accepts the exact locator through a fresh
 * stored policy. Every other passage is unavailable.
 * Message locators are omitted. Input order is kept
 * for the first occurrence of each distinct locator.
 */
export async function classifyKnowledgePassageRefs(
  db: SqlDriver,
  projectId: string,
  refs: readonly KnowledgeSourceRef[],
  options?: KnowledgeSourceOptions,
): Promise<readonly KnowledgeClassifiedSourceRef[]> {
  const signal = options?.signal;
  throwIfAborted(signal);
  if (!Array.isArray(refs)) throw new Error('Knowledge source refs are required.');
  const seen = new Set<string>();
  const distinct: Extract<KnowledgeSourceRef, { kind: 'passage' }>[] = [];
  for (const ref of refs) {
    if (!ref || typeof ref !== 'object' || ref.kind !== 'passage') continue;
    let key: string;
    try {
      key = knowledgeSourceRefKey(ref);
    } catch {
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    distinct.push(ref);
  }
  const classified: KnowledgeClassifiedSourceRef[] = [];
  for (const ref of distinct) {
    throwIfAborted(signal);
    const resolved = await resolveKnowledgeScopedSource(db, projectId, ref, { signal });
    throwIfAborted(signal);
    const current = resolved !== null && knowledgeSourceRefKey(resolved.ref) === knowledgeSourceRefKey(ref);
    classified.push(current
      ? { ref, status: 'current', reason: 'current' }
      : { ref, status: 'unavailable', reason: 'missing' });
  }
  return classified;
}

/**
 * Resolve one locator in one project. A message uses
 * the exact message resolver. A passage uses a fresh
 * stored policy for its material. A missing or stale
 * locator returns null.
 */
export async function resolveKnowledgeScopedSource(
  db: SqlDriver,
  projectId: string,
  ref: KnowledgeSourceRef,
  options?: KnowledgeSourceOptions,
): Promise<KnowledgeScopedSource | null> {
  options?.signal?.throwIfAborted();
  if (ref.kind === 'message') return ref.documentMaterialId
    ? resolveAuthorizedDocumentMessage(db, projectId, ref, options)
    : resolveKnowledgeMessage(db, projectId, ref, options);
  const built = await buildKnowledgeMaterialReadPolicy(
    db, projectId, ref.materialId, { kind: 'stored' }, options,
  );
  if (built.status !== 'built') return null;
  return resolveKnowledgePassage(db, projectId, ref, built.policy, options);
}

/**
 * Recheck snapshot policies and every opened source
 * on the supplied driver. A changed policy revision
 * or span, a stale page, or an unresolvable source
 * returns false. This reads only authorized pages.
 */
export async function checkKnowledgeScopedSourcesCurrent(
  db: SqlDriver,
  projectId: string,
  refs: Iterable<KnowledgeSourceRef>,
  expectedPolicies: readonly KnowledgeScopedMaterialPolicy[],
  options?: KnowledgeSourceOptions,
): Promise<boolean> {
  const signal = options?.signal;
  throwIfAborted(signal);
  const currentByMaterial = new Map<string, KnowledgeScopedMaterialPolicy>();
  const currentPolicy = async (materialId: string): Promise<KnowledgeScopedMaterialPolicy | null> => {
    const cached = currentByMaterial.get(materialId);
    if (cached) return cached;
    const built = await buildKnowledgeMaterialReadPolicy(db, projectId, materialId, { kind: 'stored' }, { signal });
    throwIfAborted(signal);
    if (built.status !== 'built') return null;
    const entry: KnowledgeScopedMaterialPolicy = {
      materialId,
      policyRevision: built.policyRevision,
      policy: built.policy,
    };
    currentByMaterial.set(materialId, entry);
    return entry;
  };
  for (const expected of expectedPolicies) {
    const current = await currentPolicy(expected.materialId);
    if (!current || current.policyRevision !== expected.policyRevision
      || !policiesEqual(current.policy, expected.policy)) {
      return false;
    }
  }
  for (const ref of refs) {
    throwIfAborted(signal);
    if (ref.kind === 'message') {
      if (!(await resolveKnowledgeScopedSource(db, projectId, ref, { signal }))) return false;
      continue;
    }
    const current = await currentPolicy(ref.materialId);
    if (!current) return false;
    if (!(await resolveKnowledgePassage(db, projectId, ref, current.policy, { signal }))) return false;
  }
  return true;
}

export async function getKnowledgeGraphEvidenceVisibility(db: SqlDriver, projectId: string, signal?: AbortSignal) {
  const evidence = await listKnowledgeGraphEvidence(db, projectId);
  const refs = [...evidence.values()].flatMap((entry) => entry.refs);
  const classified = [
    ...await classifyKnowledgePassageRefs(db, projectId, refs, { signal }),
    ...await classifyKnowledgeScopedMessageRefs(db, projectId, refs, { signal }),
  ];
  const withheld = new Set(classified.filter((entry) => entry.status !== 'current').map((entry) => knowledgeSourceRefKey(entry.ref)));
  return new Set([...evidence].filter(([, entry]) => entry.refs.some((ref) => withheld.has(knowledgeSourceRefKey(ref)))).map(([key]) => key));
}

export function countKnowledgeSources(sources: readonly KnowledgeScopedSource[]) {
  const chats = new Set<string>();
  const materials = new Set<string>();
  for (const { ref } of sources) {
    if (ref.kind === 'passage') materials.add(ref.materialId);
    else if (ref.documentMaterialId) materials.add(ref.documentMaterialId);
    else if (ref.chatId) chats.add(ref.chatId);
  }
  return { chats: chats.size, materials: materials.size };
}

export async function readKnowledgeSourceCounts(db: SqlDriver, projectId: string, map: boolean, signal?: AbortSignal) {
  const { sources } = await loadKnowledgeProjectSources(db, projectId, { signal });
  const eligible = countKnowledgeSources(sources);
  if (!map) return { ...eligible, eligible };
  const streams = [...new Set(sources.map(({ streamKey }) => streamKey))];
  const checkpoints = new Map(await Promise.all(streams.map(async (stream) =>
    [stream, (await getKnowledgeStreamCheckpoint(db, projectId, stream)).sourceVersions] as const)));
  const waiting = countKnowledgeSources(sources.filter(({ streamKey, sourceKey, ref }) =>
    checkpoints.get(streamKey)?.[sourceKey] !== ref.version));
  return { ...waiting, eligible };
}
