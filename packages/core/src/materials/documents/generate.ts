import type { CoreCtx } from '../../ctx';
import { iso } from '../../ctx';
import { ulid } from '../../domain/ulid';
import { assembleDocumentParts, type DraftSegment } from './assemble';
import { documentBatches, DOCUMENT_VERSIONS, pointKey, sourceTokens, uniquePlan } from './batches';
import { documentSourceBudget, planDocumentBatch, writeDocumentChapter } from './model';
import { getConversationDocument, listConversationDocumentParts, saveDocumentPart } from './store';
import { newDocumentSources, readDocumentSources, selectDocumentEvidence, sourcePositions } from './sources';
import { DocumentGenerationError, type ChapterSummary, type DocumentPlan, type DocumentPoint, type DocumentSource, type SourceBlock } from './types';

type SourceRange = Pick<SourceBlock, 'id' | 'revision' | 'start' | 'end'>;

/** Reuse saved boundaries, never stale plans or drafts. All current revisions must match. */
async function reuseBoundaries(ctx: CoreCtx, documentId: string | undefined, sources: DocumentSource[], selected: DocumentSource[], budget: number): Promise<SourceBlock[][]> {
  if (!documentId) return documentBatches(selected, budget);
  const saved = await ctx.db.select<{ sources_json: string }>(`SELECT sources_json FROM conversation_document_batches
    WHERE document_id=$1 AND generation=(SELECT MAX(generation) FROM conversation_document_batches WHERE document_id=$1) ORDER BY ord`, [documentId]);
  const current = new Map(sources.map((s) => [s.id, s]));
  const wanted = new Set(selected.map((s) => s.id));
  const reused: SourceBlock[][] = [];
  const consumed = new Map<string, number>();
  for (const row of saved) {
    const ranges = JSON.parse(row.sources_json) as SourceRange[];
    if (!ranges.every((range) => current.get(range.id)?.revision === range.revision)) break;
    if (!ranges.every((range) => wanted.has(range.id))) break;
    const blocks = ranges.map(({ id, start, end }) => {
      const source = current.get(id)!;
      return { ...source, start, end, text: source.text.slice(start, end) };
    });
    if (sourceTokens(blocks) > budget || blocks.some((block) => block.start > (consumed.get(block.id) ?? 0))) break;
    reused.push(blocks);
    for (const block of blocks) consumed.set(block.id, Math.max(consumed.get(block.id) ?? 0, block.end));
  }
  const suffix = selected.flatMap((source) => {
    const start = consumed.get(source.id) ?? 0;
    if (start >= source.text.length) return [];
    return [{ ...source, start, text: source.text.slice(start) }];
  });
  const offsets = new Map(suffix.map(({ id, start }) => [id, start]));
  const newBatches = documentBatches(suffix, budget).map((batch) => batch.map((block) => {
    const offset = offsets.get(block.id) ?? 0;
    return { ...block, start: block.start + offset, end: block.end + offset };
  }));
  return [...reused, ...newBatches];
}

export async function generateConversationDocument(ctx: CoreCtx, input: {
  chatId: string; title?: string; purpose?: string; language?: string; threadIds?: string[];
  onProgress?: (progress: { stage: 'plan' | 'writer' | 'save'; batch: number; total: number }) => void;
}): Promise<{ parts: Awaited<ReturnType<typeof listConversationDocumentParts>>; created: number }> {
  const snapshot = await ctx.db.transaction(async (db) => {
    const tx = { ...ctx, db };
    return { ...await readDocumentSources(tx, input.chatId, input.threadIds), state: await getConversationDocument(tx, input.chatId),
      parts: await listConversationDocumentParts(tx, input.chatId),
      records: await db.select<{ status: string; points_json: string }>(`SELECT p.status,p.points_json FROM conversation_document_parts p
        JOIN conversation_documents d ON d.id=p.document_id WHERE d.chat_id=$1 ORDER BY p.part_no`, [input.chatId]) };
  });
  if (!snapshot.sources.length) throw new DocumentGenerationError('source', 'no usable source messages');
  const state = snapshot.state;
  const positions = sourcePositions(snapshot.sources);
  const fresh = newDocumentSources(snapshot.sources, state?.positions ?? {});
  if (state && !state.rebuild && !fresh.length) return { parts: snapshot.parts, created: 0 };
  const oldPoints = snapshot.records.filter((record) => record.status === 'active').flatMap((r) => JSON.parse(r.points_json) as DocumentPoint[]);
  const covered = new Set(oldPoints.map(pointKey));
  const uncoveredIds = new Set(state?.rebuild ? snapshot.records.filter((r) => r.status !== 'active')
    .flatMap((r) => JSON.parse(r.points_json) as DocumentPoint[]).filter((p) => !covered.has(pointKey(p))).flatMap((p) => p.sourceIds) : []);
  const { evidence: selected, newIds } = selectDocumentEvidence(snapshot.sources, state?.positions ?? {}, uncoveredIds);
  if (!selected.length) return { parts: snapshot.parts, created: 0 };
  const [planner, writer] = await Promise.all([
    ctx.providers.resolve('fast', { chatId: input.chatId, ...(snapshot.chat.projectId ? { projectId: snapshot.chat.projectId } : {}) }),
    ctx.providers.resolve('chat', { chatId: input.chatId, ...(snapshot.chat.projectId ? { projectId: snapshot.chat.projectId } : {}) }),
  ]);
  const purpose = (state?.purpose ?? input.purpose?.trim()) || undefined;
  const title = (state?.title ?? input.title?.trim()) || snapshot.chat.title;
  const savedSourceChanged = Object.entries(state?.positions ?? {}).some(([threadId, position]) =>
    Object.entries(position.revisions).some(([key, revision]) => positions[threadId]?.revisions[key] !== revision));
  const summary = (!savedSourceChanged ? state?.summary : undefined) ?? { discussed: '', recorded: '' };
  const budget = documentSourceBudget(planner, writer, { purpose, title, language: input.language, summary });
  const batches = await reuseBoundaries(ctx, state?.rebuild ? state.id : undefined, snapshot.sources, selected, budget);
  const segments: DraftSegment[] = [];
  const records: Array<{ sources: SourceBlock[]; inputSummary: ChapterSummary; summary: ChapterSummary; plan: DocumentPlan }> = [];
  let handoff = summary;
  let currentChapter: string | undefined;
  for (const [batchIndex, batch] of batches.entries()) {
    const inputSummary = handoff;
    input.onProgress?.({ stage: 'plan', batch: batchIndex + 1, total: batches.length });
    const rawPlan = await planDocumentBatch(planner, input.chatId, {
      purpose, language: input.language, handoff, evidence: batch, currentChapter,
      newEvidenceIds: batch.filter((source) => newIds.has(source.id)).map((source) => source.id),
    });
    const plan = uniquePlan(rawPlan, covered);
    for (const [partIndex, part] of plan.parts.entries()) {
      const startsNewPart = part.startsNewPart ?? partIndex > 0;
      if (startsNewPart) currentChapter = undefined;
      const sections: DraftSegment['sections'] = [];
      for (const chapter of part.chapters) {
        input.onProgress?.({ stage: 'writer', batch: batchIndex + 1, total: batches.length });
        const ids = new Set(chapter.points.flatMap((point) => point.sourceIds));
        const evidence = batch.filter((source) => ids.has(source.id));
        const written = await writeDocumentChapter(writer, input.chatId, {
          purpose: plan.purpose, language: input.language, chapter, evidence, handoff,
          continuesChapter: currentChapter === chapter.heading,
        });
        sections.push({ ...written, heading: chapter.heading, points: chapter.points });
        currentChapter = chapter.heading;
        for (const point of chapter.points) covered.add(pointKey(point));
        handoff = written.summary;
      }
      segments.push({ startsNewPart, sections });
    }
    records.push({ sources: batch, inputSummary, summary: handoff, plan });
  }
  const prepared = assembleDocumentParts(segments);
  if (!prepared.length) throw new DocumentGenerationError('plan', 'plan has no new points');
  input.onProgress?.({ stage: 'save', batch: batches.length, total: batches.length });
  await ctx.db.transaction(async (db) => {
    const tx = { ...ctx, db };
    const current = await readDocumentSources(tx, input.chatId, input.threadIds);
    const live = await getConversationDocument(tx, input.chatId);
    const revisions = new Map(current.sources.map((source) => [source.key, source.revision]));
    if (current.chat.projectId !== snapshot.chat.projectId || live?.lastPartId !== state?.lastPartId || live?.generation !== state?.generation
      || snapshot.sources.some((source) => revisions.get(source.key) !== source.revision)) throw new DocumentGenerationError('save', 'sources or document changed; start a new request');
    const documentId = state?.id ?? ulid();
    if (!state) await db.execute('INSERT INTO conversation_documents (id,chat_id,title,purpose,created_at) VALUES ($1,$2,$3,$4,$5)',
      [documentId, input.chatId, title, purpose ?? null, iso(ctx)]);
    const generation = (state?.generation ?? 0) + 1;
    let previousPartId = state?.lastPartId ?? null;
    const maximum = await db.select<{ n: number }>('SELECT COALESCE(MAX(part_no),0) n FROM conversation_document_parts WHERE document_id=$1', [documentId]);
    let number = maximum[0]!.n;
    for (const part of prepared) {
      number++;
      previousPartId = await saveDocumentPart(tx, { documentId, partNumber: number, previousPartId, projectId: snapshot.chat.projectId,
        chatId: input.chatId, title: `${title} · ${number} · ${part.heading}`, body: part.body, summary: part.summary, positions, points: part.points });
    }
    for (const [ord, record] of records.entries()) await db.execute(`INSERT INTO conversation_document_batches
      (id,document_id,generation,ord,sources_json,input_summary_json,summary_json,plan_json,versions_json) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [ulid(), documentId, generation, ord, JSON.stringify(record.sources.map(({ id, revision, start, end }) => ({ id, revision, start, end }))), JSON.stringify(record.inputSummary), JSON.stringify(record.summary), JSON.stringify(record.plan),
        JSON.stringify({ ...DOCUMENT_VERSIONS, planner: `${planner.provider.id}:${planner.model}`, writer: `${writer.provider.id}:${writer.model}` })]);
    await db.execute(`UPDATE conversation_documents SET last_part_id=$2,positions_json=$3,summary_json=$4,generation=$5,rebuild=0 WHERE id=$1`,
      [documentId, previousPartId, JSON.stringify(positions), JSON.stringify(handoff), generation]);
  });
  return { parts: await listConversationDocumentParts(ctx, input.chatId), created: prepared.length };
}
