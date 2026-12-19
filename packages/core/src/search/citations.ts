import type { DocumentAnchor } from '../materials/reader';
import type { Passage } from '../materials/bookTools';
import type { CoreCtx } from '../ctx';

export interface CitationSource {
  marker: number;
  chunkId: number;
}

export interface ParsedCitation {
  marker: number;
  chunkId: number | null;
  known: boolean;
}

export async function saveCitations(
  ctx: CoreCtx,
  messageId: string,
  text: string,
  sources: CitationSource[],
): Promise<void> {
  const parsed = parseCitations(text, sources);
  for (const cite of parsed) {
    if (!cite.known || cite.chunkId === null) continue;
    await ctx.db.execute(
      `INSERT INTO citations (message_id, chunk_id, marker) VALUES ($1,$2,$3)
       ON CONFLICT(message_id, chunk_id) DO UPDATE SET marker = excluded.marker`,
      [messageId, cite.chunkId, cite.marker],
    );
  }
}

export function parseCitations(text: string, sources: CitationSource[]): ParsedCitation[] {
  const seen = new Set<number>();
  const out: ParsedCitation[] = [];
  for (const match of text.matchAll(/\[S(\d+)\]/g)) {
    const marker = Number(match[1]);
    if (seen.has(marker)) continue;
    seen.add(marker);
    const source = sources.find((item) => item.marker === marker);
    out.push(source ? { marker, chunkId: source.chunkId, known: true } : { marker, chunkId: null, known: false });
  }
  return out;
}

export async function savePassages(ctx: CoreCtx, messageId: string, text: string, passages: Passage[]) {
  const markers = new Set([...text.matchAll(/\[S(\d+)\]/g)].map((match) => Number(match[1])));
  for (const p of passages) {
    if (!markers.has(p.marker)) continue;
    const [page] = await ctx.db.select<{ text: string }>('SELECT text FROM pages WHERE material_id=$1 AND page_no=$2', [
      p.materialId,
      p.page,
    ]);
    const start = page?.text.indexOf(p.excerpt) ?? -1;
    const unique = start >= 0 && page?.text.lastIndexOf(p.excerpt) === start;
    await ctx.db.execute(
      `INSERT OR IGNORE INTO source_links(message_id,marker,material_id,project_id,version,title,page,excerpt,start_offset,end_offset)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        messageId,
        p.marker,
        p.materialId,
        p.projectId,
        p.version,
        p.title,
        p.page,
        p.excerpt,
        unique ? start : null,
        unique ? start + p.excerpt.length : null,
      ],
    );
    if (p.chunkId)
      await ctx.db.execute(
        `INSERT OR IGNORE INTO citations(message_id,chunk_id,marker)
       SELECT $1,id,$2 FROM chunks WHERE id=$3 AND material_id=$4 AND text=$5`,
        [messageId, p.marker, p.chunkId, p.materialId, p.excerpt],
      );
  }
}

export async function messageSources(ctx: CoreCtx, messageId: string) {
  const rows = await ctx.db.select<
    Passage & { available: number; anchor: string | null; start: number | null; end: number | null }
  >(
    `SELECT s.marker,s.material_id AS materialId,s.project_id AS projectId,s.version,s.title,s.page,s.excerpt,s.start_offset AS start,s.end_offset AS end,
      m.id IS NOT NULL AS available, CASE WHEN s.marker=0 THEN t.document_anchor END AS anchor
     FROM source_links s JOIN messages msg ON msg.id=s.message_id JOIN threads t ON t.id=msg.thread_id
     LEFT JOIN chats c ON c.id=t.chat_id
     LEFT JOIN materials m ON m.id=s.material_id AND m.project_id=s.project_id AND m.blob_sha256 IS s.version
       AND m.project_id=COALESCE(t.document_project_id,c.project_id)
     WHERE s.message_id=$1 ORDER BY s.marker`,
    [messageId],
  );
  return rows.map(({ anchor, ...source }) => ({
    ...source,
    focus: anchor
      ? (JSON.parse(anchor) as DocumentAnchor).selection
      : source.start !== null && source.end !== null
        ? {
            type: 'text' as const,
            ranges: [
              {
                start: source.start,
                end: source.end,
                page: source.page,
                text: source.excerpt,
              },
            ],
          }
        : null,
  }));
}
