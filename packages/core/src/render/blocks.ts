import { prepareMarkdown } from './markdownSource';

export type DiagramKind = 'mermaid' | 'vega-lite' | 'function-plot';

export type RenderBlock =
  | { type: 'markdown'; text: string }
  | { type: 'code'; lang: string; text: string; complete: boolean }
  | { type: 'math'; display: boolean; text: string; complete: boolean }
  | { type: 'diagram'; kind: DiagramKind; text: string; complete: boolean; valid: boolean };

const DIAGRAMS = new Set<DiagramKind>(['mermaid', 'vega-lite', 'function-plot']);

/** Normalize \( \) / \[ \] into $ / $$ before block scanning. */
export function normalizeMathDelimiters(source: string): string {
  return prepareMarkdown(source).text;
}

export function parseBlocks(raw: string): RenderBlock[] {
  const source = normalizeMathDelimiters(raw);
  const blocks: RenderBlock[] = [];
  let prose = '';
  let i = 0;

  const flush = () => {
    if (prose.length === 0) return;
    blocks.push({ type: 'markdown', text: prose });
    prose = '';
  };

  while (i < source.length) {
    if (source.startsWith('```', i)) {
      flush();
      const fenceEnd = source.indexOf('\n', i);
      const header = fenceEnd === -1 ? source.slice(i + 3) : source.slice(i + 3, fenceEnd);
      const lang = header.trim().toLowerCase();
      const bodyStart = fenceEnd === -1 ? source.length : fenceEnd + 1;
      const close = source.indexOf('\n```', bodyStart);
      const complete = close !== -1;
      const text = complete ? source.slice(bodyStart, close) : source.slice(bodyStart);
      i = complete ? close + 4 : source.length;
      if (DIAGRAMS.has(lang as DiagramKind)) {
        const kind = lang as DiagramKind;
        blocks.push({ type: 'diagram', kind, text, complete, valid: complete && diagramValid(kind, text) });
      } else {
        blocks.push({ type: 'code', lang, text, complete });
      }
      continue;
    }
    if (source.startsWith('$$', i)) {
      flush();
      const close = source.indexOf('$$', i + 2);
      if (close === -1) {
        blocks.push({ type: 'math', display: true, text: source.slice(i + 2), complete: false });
        i = source.length;
      } else {
        blocks.push({ type: 'math', display: true, text: source.slice(i + 2, close), complete: true });
        i = close + 2;
      }
      continue;
    }
    prose += source[i];
    i++;
  }
  flush();
  return blocks;
}

export function diagramValid(kind: DiagramKind, text: string): boolean {
  const body = text.trim();
  if (!body) return false;
  if (kind === 'mermaid') {
    return /^(graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|erDiagram|journey|gantt|pie|mindmap|timeline)\b/m.test(body);
  }
  try {
    const parsed = JSON.parse(body) as { data?: unknown; values?: unknown };
    if (!parsed || typeof parsed !== 'object') return false;
    if (kind === 'function-plot') return Array.isArray(parsed.data);
    return true;
  } catch {
    return false;
  }
}
