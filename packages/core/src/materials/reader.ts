import type { CoreCtx } from '../ctx';
import { iso } from '../ctx';
import type { SqlDriver } from '../db/sqlDriver';
import { getProjectMaterial } from '../db/repos/materialsRepo';
import { createChat } from '../db/repos/chatsRepo';
import { resumeEmbeddings } from './ingest';

export interface PageRange {
  page: number;
  start: number;
  end: number;
  text: string;
}
export interface Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}
export type Selection =
  | { type: 'text'; ranges: PageRange[] }
  | { type: 'region'; page: number; rotation: number; rect: Rectangle; image: string };

export interface DocumentDraft {
  id: string;
  projectId: string;
  materialId: string;
  version: string | null;
  selection: Selection;
}

export interface DocumentAnchor extends DocumentDraft {
  title: string;
  before: string;
  after: string;
}

export type Discussion = { id: string; title: string; anchor: DocumentAnchor };
export type ReadingState = {
  page: number;
  offset: number;
  zoom: number;
  rotation: number;
  sourceOffset?: number | undefined;
  panel?: DocumentDraft | undefined;
  drafts: Record<string, string>;
};

export function selectionPage(selection: Selection) {
  return selection.type === 'region' ? selection.page : selection.ranges[0]!.page;
}

export function quotation(selection: Selection) {
  return selection.type === 'region' ? '' : selection.ranges.map((r) => r.text).join('\n');
}

export async function readPages(db: SqlDriver, id: string, from = 1, to = Number.MAX_SAFE_INTEGER) {
  return db.select<{ page: number; text: string }>(
    'SELECT page_no AS page,text FROM pages WHERE material_id=$1 AND page_no BETWEEN $2 AND $3 ORDER BY page_no',
    [id, from, to],
  );
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Search page-by-page so exact lookup does not materialize the whole book. */
export async function searchExactPages(
  db: SqlDriver,
  materialId: string,
  query: string,
  limit = 5,
  signal?: AbortSignal,
) {
  const terms = query.trim().split(/\s+/u);
  if (!terms.length || !terms[0]) return [];
  const pattern = new RegExp(terms.map(escapeRegExp).join('\\s+'), 'giu');
  const matches: Array<{ page: number; text: string }> = [];
  let after = 0;
  while (matches.length < limit) {
    signal?.throwIfAborted();
    const pages = await db.select<{ page: number; text: string }>(
      'SELECT page_no AS page,text FROM pages WHERE material_id=$1 AND page_no>$2 ORDER BY page_no LIMIT 32',
      [materialId, after],
    );
    if (!pages.length) break;
    for (const page of pages) {
      signal?.throwIfAborted();
      for (const match of page.text.matchAll(pattern)) {
        matches.push({ page: page.page, text: match[0] });
        if (matches.length >= limit) break;
      }
      after = page.page;
      if (matches.length >= limit) break;
    }
  }
  return matches;
}

export async function documentAnchor(db: SqlDriver, id: string): Promise<DocumentAnchor | null> {
  const [row] = await db.select<{ anchor: string | null }>(
    'SELECT document_anchor AS anchor FROM threads WHERE id=$1',
    [id],
  );
  return row?.anchor ? JSON.parse(row.anchor) : null;
}

export async function prepareDiscussion(ctx: CoreCtx, draft: DocumentDraft, question: string) {
  const { projectId, materialId, selection, version, id } = draft;
  const book = await getProjectMaterial(ctx.db, projectId, materialId);
  if (book.blobSha256 !== version || !question.trim()) throw new Error('invalid source');
  if (selection.type === 'text' && !selection.ranges.length) throw new Error('empty selection');
  const first = selectionPage(selection);
  const last = selection.type === 'text' ? selection.ranges.at(-1)!.page : first;
  if (!Number.isSafeInteger(first) || first < 1 || last < first || last > first + 1)
    throw new Error('invalid page range');
  const pages = await readPages(ctx.db, materialId, first - 1, last + 1);
  if (pages.length && !pages.some((p) => p.page === first)) throw new Error('page unavailable');
  const text = (page: number) => pages.find((item) => item.page === page)?.text ?? '';
  let before = text(first - 1);
  let after = text(last + 1);
  if (selection.type === 'text') {
    for (const [i, range] of selection.ranges.entries()) {
      if (
        range.page !== first + i ||
        !Number.isInteger(range.start) ||
        !Number.isInteger(range.end) ||
        range.start < 0 ||
        range.end > text(range.page).length ||
        !range.text.trim() ||
        text(range.page).slice(range.start, range.end) !== range.text
      )
        throw new Error('stale selection');
    }
    before += '\n' + text(first).slice(0, selection.ranges[0]!.start);
    after = text(last).slice(selection.ranges.at(-1)!.end) + '\n' + after;
  } else {
    const { x, y, width, height } = selection.rect;
    if (
      ![0, 90, 180, 270].includes(selection.rotation) ||
      selection.image.length > 16_000_000 ||
      ![x, y, width, height].every(Number.isFinite) ||
      Math.min(x, y) < 0 ||
      Math.min(width, height) <= 0 ||
      x + width > 1.00001 ||
      y + height > 1.00001 ||
      book.kind !== 'pdf' ||
      !selection.image.startsWith('data:image/png;base64,')
    ) {
      throw new Error('invalid region');
    }
    before += '\n' + text(first);
  }
  const anchor: DocumentAnchor = {
    id,
    projectId,
    materialId,
    version,
    selection,
    title: book.title,
    before: before.slice(-1800),
    after: after.slice(0, 1800),
  };
  const now = iso(ctx);
  await ctx.db.execute(
    `INSERT INTO threads(id,kind,anchor_type,anchor_material_id,anchor_page,anchor_text,title,document_project_id,document_anchor,created_at,updated_at)
     VALUES($1,'custom','document',$2,$3,$4,$5,$6,$7,$8,$8)`,
    [id, materialId, first, quotation(selection), question.trim().slice(0, 80), projectId, JSON.stringify(anchor), now],
  );
}

export function readerFor(ctx: CoreCtx, projectId: string, materialId: string) {
  const get = () => getProjectMaterial(ctx.db, projectId, materialId);
  return {
    async open() {
      const book = await get();
      const [row] = await ctx.db.select<{ state: string | null; version: number }>(
        'SELECT state_json AS state, reader_version AS version FROM materials LEFT JOIN reader_state ON material_id=id WHERE id=$1',
        [materialId],
      );
      const state: ReadingState = row?.state
        ? JSON.parse(row.state)
        : { page: 1, offset: 0, zoom: 1, rotation: 0, drafts: {} };
      const original = book.kind === 'pdf' || book.kind === 'image';
      const bytes = original && book.blobSha256 ? await ctx.files.read(book.blobSha256) : null;
      if (book.kind === 'pdf' && !bytes) throw new Error('original unavailable');
      return {
        title: book.title,
        kind: book.kind,
        version: book.blobSha256,
        bytes,
        state,
        outdated: book.kind === 'pdf' && !row?.version && book.status !== 'parsing',
      };
    },
    async pages() {
      const book = await get();
      return { pages: await readPages(ctx.db, materialId), status: book.status, title: book.title };
    },
    async save(state: ReadingState) {
      if (state.panel && (state.panel.projectId !== projectId || state.panel.materialId !== materialId))
        throw new Error('invalid reader state');
      await ctx.db.execute(
        `INSERT INTO reader_state(material_id,state_json)
        SELECT id,$3 FROM materials WHERE id=$1 AND project_id=$2
        ON CONFLICT(material_id) DO UPDATE SET state_json=excluded.state_json`,
        [materialId, projectId, JSON.stringify(state)],
      );
    },
    async discussions(): Promise<Discussion[]> {
      const rows = await ctx.db.select<{ id: string; title: string; anchor: string }>(
        `SELECT id,title,document_anchor AS anchor FROM threads WHERE document_project_id=$1
         AND json_extract(document_anchor,'$.materialId')=$2 ORDER BY anchor_page,created_at`,
        [projectId, materialId],
      );
      return rows.map((row) => ({ ...row, anchor: JSON.parse(row.anchor) }));
    },
    async removeDiscussion(id: string) {
      await ctx.db.transaction(async (db) => {
        await db.execute(
          `DELETE FROM threads WHERE id=$1 AND document_project_id=$2
        AND json_extract(document_anchor,'$.materialId')=$3`,
          [id, projectId, materialId],
        );
        await db.execute(
          `UPDATE reader_state SET state_json=json_remove(state_json,'$.panel')
        WHERE material_id=$1 AND json_extract(state_json,'$.panel.id')=$2 AND EXISTS
        (SELECT 1 FROM materials WHERE id=$1 AND project_id=$3)`,
          [materialId, id, projectId],
        );
      });
    },
    async startChat() {
      const book = await get();
      return createChat(ctx.db, { projectId, title: book.title, sourceMaterialId: materialId, now: iso(ctx) });
    },
    async vision() {
      const resolved = await ctx.providers.resolve('thread', { projectId });
      return resolved.caps.vision;
    },
    resume: async () => {
      await get();
      await resumeEmbeddings(ctx, materialId);
    },
  };
}

export async function chatBook(db: SqlDriver, chatId: string) {
  const [book] = await db.select<{
    id: string;
    title: string | null;
    version: string | null;
    projectId: string | null;
  }>(
    `SELECT c.source_material_id AS id,m.title,m.blob_sha256 AS version,m.project_id AS projectId
     FROM chats c LEFT JOIN materials m ON m.id=c.source_material_id AND m.project_id=c.project_id
     WHERE c.id=$1 AND c.source_material_id IS NOT NULL`,
    [chatId],
  );
  return book;
}

export function findMatches(pages: { page: number; text: string }[], query: string) {
  const matches: PageRange[] = [];
  if (!query) return matches;
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  for (const { page, text } of pages) {
    for (const match of text.matchAll(pattern)) {
      matches.push({ page, start: match.index, end: match.index + match[0].length, text: match[0] });
    }
  }
  return matches;
}

// Older chunks may have normalized paragraph breaks. Never choose between duplicate matches.
export function locateExcerpt(text: string, page: number, excerpt: string): PageRange | undefined {
  if (!excerpt.trim()) return;
  const direct = findMatches([{ page: page, text }], excerpt);
  if (direct.length === 1) return direct[0];
  if (direct.length > 1) return;
  const normalized = excerpt.trim().split(/\s+/).join(' ');
  const offsets: number[] = [];
  const flattened = text.replace(/\s+|\S/g, (value, offset: number) => {
    offsets.push(offset);
    return value.trim() ? value : ' ';
  });
  const first = flattened.indexOf(normalized);
  if (first < 0 || first !== flattened.lastIndexOf(normalized)) return;
  const start = offsets[first]!;
  const end = offsets[first + normalized.length] ?? text.length;
  return { page: page, start, end, text: text.slice(start, end) };
}
