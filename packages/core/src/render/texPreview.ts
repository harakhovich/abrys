export interface TexFormula {
  tex: string;
  display: boolean;
  /** UTF-16 bounds of the formula body in the original fence. */
  start: number;
  end: number;
}

/** Extract explicit math regions, not a LaTeX document compiler. Never modifies the source. */
export function extractTexFormulas(source: string): TexFormula[] {
  const formulas: TexFormula[] = [];
  const escaped = (offset: number) => {
    let slashes = 0;
    while (offset > 0 && source[--offset] === '\\') slashes++;
    return slashes % 2 === 1;
  };
  for (let offset = 0; offset < source.length;) {
    if (source[offset] === '%' && !escaped(offset)) {
      const newline = source.indexOf('\n', offset);
      offset = newline < 0 ? source.length : newline + 1;
      continue;
    }
    const opener = !escaped(offset) && ['\\[', '\\(', '$$', '$'].find((value) => source.startsWith(value, offset));
    if (!opener) { offset++; continue; }
    const closer = opener === '\\[' ? '\\]' : opener === '\\(' ? '\\)' : opener;
    const start = offset + opener.length;
    let end = start;
    while (end < source.length) {
      if (source[end] === '%' && !escaped(end)) {
        const newline = source.indexOf('\n', end);
        end = newline < 0 ? source.length : newline + 1;
        continue;
      }
      if (!escaped(end) && source.startsWith(closer, end)) break;
      end++;
    }
    // An unfinished outer region is source, not a container for nested delimiters.
    // Stop scanning instead of repeatedly searching the same suffix.
    if (end >= source.length) break;
    if (source.slice(start, end).trim()) formulas.push({ tex: source.slice(start, end), start, end, display: opener === '$$' || opener === '\\[' });
    offset = end + closer.length;
  }
  return formulas;
}
