export interface ParsedPage {
  pageNo: number;
  layout?: string;
  text: string;
  headingPath: string | null;
}

export interface PdfExtraction {
  pages: ParsedPage[];
  title: string | null;
  author: string | null;
}

export interface ParsedDoc {
  kind: 'pdf' | 'markdown' | 'text' | 'image' | 'url';
  pages: ParsedPage[];
  needsOcr: boolean;
}

export function parseByName(name: string, bytes: Uint8Array): ParsedDoc {
  const lower = name.toLowerCase();
  if (/\.(png|jpe?g|gif|webp)$/.test(lower)) return { kind: 'image', pages: [], needsOcr: true };
  const text = decodeText(bytes);
  if (lower.endsWith('.pdf') || text.startsWith('%PDF')) return parsePdf(text);
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return parseMarkdown(text);
  return { kind: 'text', pages: [{ pageNo: 1, text: text.trim(), headingPath: null }], needsOcr: false };
}

export function parseMarkdown(text: string): ParsedDoc {
  const pages: ParsedPage[] = [];
  const lines = text.replace(/^\uFEFF/, '').split('\n');
  const stack: string[] = [];
  let buf: string[] = [];
  const flush = () => {
    const body = buf.join('\n').trim();
    buf = [];
    if (!body) return;
    pages.push({ pageNo: pages.length + 1, text: body, headingPath: stack.join(' / ') || null });
  };
  for (const line of lines) {
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      if (buf.length) flush();
      const level = heading[1]!.length;
      stack.splice(level - 1);
      stack[level - 1] = heading[2]!.trim();
      buf.push(line);
      continue;
    }
    buf.push(line);
  }
  flush();
  return { kind: 'markdown', pages: pages.filter((p) => p.text.length > 0), needsOcr: false };
}

/** Minimal PDF text pull: literal strings in parentheses, split on page objects. Empty pages need OCR. */
export function parsePdf(raw: string): ParsedDoc {
  const pieces = raw.split(/\/Type\s*\/Page(?!s)/);
  const bodies = pieces.length > 1 ? pieces.slice(1) : [raw];
  const pages = bodies.map((body, index) => {
    const strings = [...body.matchAll(/\(([^)\\]*)\)/g)].map((m) => m[1] ?? '').filter(Boolean);
    return { pageNo: index + 1, text: strings.join(' ').trim(), headingPath: null };
  });
  const withText = pages.filter((page) => page.text.length > 0);
  if (withText.length === 0) return { kind: 'pdf', pages: [{ pageNo: 1, text: '', headingPath: null }], needsOcr: true };
  const emptyRatio = withText.length / pages.length;
  return { kind: 'pdf', pages: withText, needsOcr: pages.length > 1 && emptyRatio < 0.2 };
}

export function htmlToMarkdown(html: string): { title: string; markdown: string } {
  const title = /<title>([^<]*)<\/title>/i.exec(html)?.[1]?.trim() || 'Web page';
  const article = /<article[\s\S]*?>([\s\S]*?)<\/article>/i.exec(html)?.[1] ?? html;
  const markdown = article
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
    .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, '\n$1\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, markdown };
}

function decodeText(bytes: Uint8Array): string {
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if (utf8.includes('\uFFFD') && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes);
  }
  return utf8;
}
