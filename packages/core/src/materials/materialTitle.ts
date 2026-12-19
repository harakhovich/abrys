import type { ParsedPage, PdfExtraction } from './parse';

export function fileStem(name: string): string {
  return name.replace(/\.(?:pdf|md|markdown|txt)$/i, '').trim() || name;
}

export function filenameTitle(name: string): string {
  const stem = fileStem(name);
  const slug = /^\p{Ll}[\p{Ll}\p{N}]*(?:-[\p{Ll}\p{N}]+){2,}$/u.test(stem);
  return (slug ? stem.replaceAll('-', ' ') : stem)
    .replace(/_+|\s*--+\s*/gu, ' ')
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/\s+/gu, ' ')
    .trim() || stem;
}

function titleLine(text: string): boolean {
  return text.length <= 160 && /\p{L}{3}/u.test(text) && !/[.!?]$/u.test(text);
}

function firstPageTitle(page: ParsedPage | undefined): string | null {
  if (!page?.layout) return null;
  let runs: unknown;
  try {
    runs = (JSON.parse(page.layout) as { runs?: unknown } | null)?.runs;
  } catch {
    return null;
  }
  if (!Array.isArray(runs)) return null;

  // PDF extraction stores UTF-16 offsets followed by the text transform.
  const fonts = runs.flatMap((run: unknown) => {
    if (!Array.isArray(run)) return [];
    const [start, length, , , c, d] = run as unknown[];
    if (typeof start !== 'number' || typeof length !== 'number' || typeof c !== 'number' || typeof d !== 'number') return [];
    const size = Math.hypot(c, d);
    return start < 6000 && length > 0 && size > 0 ? [{ start, size }] : [];
  });
  const lines = [...page.text.slice(0, 6000).matchAll(/[^\n]+/g)].flatMap((line) => {
    const text = line[0].replace(/\s+/gu, ' ').trim();
    if (!text) return [];
    const size = fonts.reduce((largest, font) =>
      font.start >= line.index && font.start < line.index + line[0].length ? Math.max(largest, font.size) : largest, 0);
    return size ? [{ text, size }] : [];
  });
  const sizes = lines.map((line) => line.size).sort((a, b) => a - b);
  const typical = sizes[Math.floor((sizes.length - 1) / 3)];
  if (!typical) return null;
  const largest = Math.max(...lines.slice(0, 8).map((line) => line.size));
  if (largest < typical * 1.25) return null;
  const heading = lines.slice(0, 8).findIndex((line) => line.size >= largest * 0.9 && titleLine(line.text));
  if (heading < 0) return null;
  const title = [lines[heading]!.text];
  for (const line of lines.slice(heading + 1, heading + 3)) {
    if (line.size < largest * 0.9 || !titleLine(line.text) || [...title, line.text].join(' ').length > 160) break;
    title.push(line.text);
  }
  return title.join(' ');
}

export function extractedPdfTitle(extraction: PdfExtraction, filename: string | null): string | null {
  const title = extraction.title?.replace(/\s+/gu, ' ').trim();
  const isPlaceholder = title && /^(?:untitled|document)(?:\s*\d+)?$|^microsoft word\s*[-–]/iu.test(title);
  const matchesFilename = title && filename && filenameTitle(title).toLowerCase() === filenameTitle(filename).toLowerCase();
  if (title && !isPlaceholder && !matchesFilename) return title;
  return firstPageTitle(extraction.pages.find((page) => page.pageNo === 1));
}
