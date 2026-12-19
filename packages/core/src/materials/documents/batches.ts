import { estimateTokens } from '../../context/tokens';
import { DocumentGenerationError, type DocumentPlan, type DocumentPoint, type DocumentSource, type SourceBlock, planSchema } from './types';

export const DOCUMENT_VERSIONS = { splitter: 'balanced-blocks-v2', tokenizer: 'chars-3.5-v1', prompt: 'two-stage-v2' };
export const SUMMARY_TOKENS = 160;

export function evidenceForModel(blocks: SourceBlock[]) {
  return blocks.map(({ id, speaker, text, parentMessageId }) => ({
    id, speaker, text, ...(parentMessageId ? { parent: 'M' + parentMessageId } : {}),
  }));
}

export function sourceTokens(blocks: SourceBlock[]): number {
  return estimateTokens(JSON.stringify(evidenceForModel(blocks)));
}

function sourceBlock(source: DocumentSource, start: number, end: number): SourceBlock {
  return { ...source, text: source.text.slice(start, end), start, end };
}

function splitSource(source: DocumentSource, budget: number): SourceBlock[] {
  const blocks: SourceBlock[] = [];
  let start = 0;
  while (start < source.text.length) {
    let end = source.text.length;
    const remaining = sourceBlock(source, start, end);
    if (sourceTokens([remaining]) > budget) {
      // Search for the last code point that fits the measured model payload.
      let low = start;
      let high = end;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (sourceTokens([sourceBlock(source, start, middle)]) <= budget) low = middle;
        else high = middle - 1;
      }
      end = low;
      const piece = source.text.slice(start, end);
      const paragraphEnd = piece.lastIndexOf('\n') + 1;
      const wordEnd = piece.lastIndexOf(' ') + 1;
      const boundary = paragraphEnd > piece.length / 2 ? paragraphEnd : wordEnd;
      if (boundary > piece.length / 2) end = start + boundary;
      const next = source.text.charCodeAt(end);
      if (next >= 0xdc00 && next <= 0xdfff) end--;
    }
    if (end <= start) throw new DocumentGenerationError('source', 'message evidence exceeds the model window');
    blocks.push(sourceBlock(source, start, end));
    start = end;
  }
  return blocks;
}

function overlappingTail(batch: SourceBlock[], overlap: number): SourceBlock[] {
  const tail: SourceBlock[] = [];
  for (let index = batch.length - 1; index >= 0; index--) {
    const block = batch[index]!;
    if (sourceTokens([block, ...tail]) <= overlap) {
      tail.unshift(block);
      continue;
    }
    let low = 0;
    let high = block.text.length;
    while (low < high) {
      const size = Math.ceil((low + high) / 2);
      const suffix = { ...block, start: block.end - size, text: block.text.slice(-size) };
      if (sourceTokens([suffix, ...tail]) <= overlap) low = size;
      else high = size - 1;
    }
    let start = block.text.length - low;
    const first = block.text.charCodeAt(start);
    if (first >= 0xdc00 && first <= 0xdfff) start++;
    if (start < block.text.length) {
      tail.unshift({ ...block, start: block.start + start, text: block.text.slice(start) });
    }
    break;
  }
  return tail;
}

/** Balance batches by the actual evidence payload and keep exact ranges through overlap. */
export function documentBatches(sources: DocumentSource[], budget: number, overlap = Math.floor(budget / 10)): SourceBlock[][] {
  if (budget < 64 || overlap < 0 || overlap >= budget) throw new DocumentGenerationError('source', 'model source budget is too small');
  const blocks = sources.flatMap((source) => splitSource(source, budget - overlap));
  if (!blocks.length) return [];
  const total = sourceTokens(blocks);
  const count = Math.max(1, Math.ceil((total - overlap) / (budget - overlap)));
  const target = Math.min(budget, Math.ceil((total + (count - 1) * overlap) / count));
  const result: SourceBlock[][] = [];
  let index = 0;
  let tail: SourceBlock[] = [];
  while (index < blocks.length) {
    const batch = [...tail];
    const start = index;
    while (index < blocks.length) {
      const next = blocks[index]!;
      const tokens = sourceTokens([...batch, next]);
      if (tokens > budget || (index > start && tokens > target)) break;
      batch.push(next);
      index++;
    }
    if (index === start) {
      tail = [];
      continue;
    }
    result.push(batch);
    tail = overlappingTail(batch, overlap);
  }
  return result;
}

/** These are structural checks; support and useful attribution need semantic evaluation. */
export function validateDocumentPlan(value: unknown, sources: DocumentSource[], explicitPurpose?: string): DocumentPlan {
  const parsed = planSchema.safeParse(value);
  if (!parsed.success) throw new DocumentGenerationError('plan', parsed.error.message);
  const plan = parsed.data;
  if (explicitPurpose && (plan.purposeOrigin !== 'user' || plan.purpose !== explicitPurpose)) throw new DocumentGenerationError('plan', 'explicit user purpose changed');
  const byId = new Map(sources.map((source) => [source.id, source]));
  for (const point of plan.parts.flatMap((part) => part.chapters.flatMap((chapter) => chapter.points))) {
    for (const id of point.sourceIds) {
      const source = byId.get(id);
      if (!source) throw new DocumentGenerationError('plan', `unknown source ${id}`);
    }
    if (point.attribution.kind !== 'inference' && !point.sourceIds.some((id) => byId.get(id)?.speaker === point.attribution.speaker)) {
      throw new DocumentGenerationError('plan', 'speaker does not match evidence');
    }
    if (point.attribution.kind !== 'reported' && point.attribution.reportedSpeaker) throw new DocumentGenerationError('plan', 'reported speaker requires reported attribution');
  }
  return plan;
}

export function pointKey(point: DocumentPoint): string {
  return JSON.stringify([point.text.toLowerCase().replace(/\s+/g, ' ').trim(), [...new Set(point.sourceIds)].sort(), point.attribution]);
}
export function uniquePlan(plan: DocumentPlan, previousPoints: ReadonlySet<string>): DocumentPlan {
  const covered = new Set(previousPoints);
  const parts = plan.parts.flatMap((part) => {
    const chapters = part.chapters.flatMap((chapter) => {
      const points = chapter.points.filter((point) => {
        const key = pointKey(point);
        if (covered.has(key)) return false;
        covered.add(key);
        return true;
      });
      return points.length ? [{ ...chapter, points }] : [];
    });
    return chapters.length ? [{ ...part, chapters }] : [];
  });
  return { ...plan, parts };
}
