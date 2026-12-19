import { countTokens } from '../context/tokens';

export interface ChunkDraft {
  text: string;
  headingPath: string | null;
  tokenCount: number;
  pageStart: number;
  pageEnd: number;
}

const TARGET = 450;
const OVERLAP = 60;

/** Split pages into ~450-token chunks. Display math $$...$$ is never cut. */
export function chunkPages(pages: Array<{ pageNo: number; text: string; headingPath?: string | null }>): ChunkDraft[] {
  const out: ChunkDraft[] = [];
  for (const page of pages) {
    const blocks = protectMath(page.text);
    let buf = '';
    let bufTokens = 0;
    const flush = () => {
      const text = buf.trim();
      if (!text) return;
      out.push({
        text,
        headingPath: page.headingPath ?? null,
        tokenCount: countTokens(text),
        pageStart: page.pageNo,
        pageEnd: page.pageNo,
      });
    };
    for (const block of blocks) {
      const tokens = countTokens(block);
      if (buf && bufTokens + tokens > TARGET) {
        flush();
        const tail = tailOverlap(buf);
        buf = tail ? `${tail}\n${block}` : block;
        bufTokens = countTokens(buf);
      } else {
        buf = buf ? `${buf}\n${block}` : block;
        bufTokens += tokens;
      }
    }
    flush();
  }
  return out;
}

function protectMath(text: string): string[] {
  const parts: string[] = [];
  const re = /\$\$[\s\S]*?\$\$/g;
  let last = 0;
  for (const match of text.matchAll(re)) {
    const index = match.index ?? 0;
    if (index > last) parts.push(...splitParagraphs(text.slice(last, index)));
    parts.push(match[0]);
    last = index + match[0].length;
  }
  if (last < text.length) parts.push(...splitParagraphs(text.slice(last)));
  return parts.filter((part) => part.trim().length > 0);
}

function splitParagraphs(text: string): string[] {
  return text.split(/\n{2,}/);
}

function tailOverlap(text: string): string {
  const words = text.trim().split(/\s+/);
  const tail: string[] = [];
  let tokens = 0;
  for (let i = words.length - 1; i >= 0; i--) {
    const word = words[i] ?? '';
    tokens += countTokens(word);
    if (tokens > OVERLAP) break;
    tail.unshift(word);
  }
  return tail.join(' ');
}
