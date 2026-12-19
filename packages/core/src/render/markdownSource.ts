export interface MarkdownSource {
  text: string;
  mathByStart: Record<number, string>;
  /** UTF-16 boundaries in the original Markdown, including normalized TeX. */
  sourceOffsets: number[];
}

/** Adapt explicit TeX delimiters to remark-math. Bare dollars are literal text.
 * Only complete formulas are normalized; stored source is never changed. */
export function prepareMarkdown(raw: string): MarkdownSource {
  let text = '';
  const sourceOffsets: number[] = [0];
  const append = (value: string, start: number, end = start + value.length) => {
    for (let at = 0; at < value.length; at++) sourceOffsets[text.length + at] = start + Math.min(at, end - start);
    text += value;
    sourceOffsets[text.length] = end;
  };
  let math: { close: string; delimiter: string; start: number; bodyStart: number; flow: boolean; prefix: string; table: boolean } | null = null;
  const mathByStart: Record<number, string> = {};
  const tables = [...raw.matchAll(/^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*\r?$/gm)].map((separator) => {
    const start = raw.lastIndexOf('\n', separator.index - 2) + 1;
    const after = raw.slice(separator.index + separator[0].length);
    const blank = /\r?\n[ \t]*\r?\n/.exec(after);
    return { start, end: blank ? separator.index + separator[0].length + blank.index : raw.length };
  });
  const openMath = (close: string, delimiter: string, offset: number, bodyStart: number) => {
    const lineStart = raw.lastIndexOf('\n', offset - 1) + 1;
    const closeAt = raw.indexOf(close, bodyStart);
    const lineEnd = closeAt < 0 ? -1 : raw.indexOf('\n', closeAt + close.length);
    const flow = delimiter === '$$' && /^[ \t>]*$/.test(raw.slice(lineStart, offset)) &&
      (closeAt < 0 || !raw.slice(closeAt + close.length, lineEnd < 0 ? raw.length : lineEnd).trim());
    const prefix = flow ? raw.slice(lineStart, offset) : '';
    const opened = { close, delimiter, start: text.length, bodyStart, flow, prefix, table: tables.some((table) => offset >= table.start && offset <= table.end) };
    append(delimiter, offset, bodyStart);
    if (flow && raw[bodyStart] !== '\n' && raw[bodyStart] !== '\r') append(`\n${prefix}`, bodyStart, bodyStart);
    return opened;
  };
  const findClose = (close: string, start: number) => {
    // Never let an unfinished expression consume later paragraphs.
    const boundary = /\r?\n[ \t]*\r?\n/.exec(raw.slice(start));
    const limit = boundary ? start + boundary.index : raw.length;
    for (let at = start; at < limit; at++) {
      if (raw.startsWith(close, at)) return at;
      if (raw[at] === '\\') at++;
    }
    return -1;
  };
  let i = 0;
  while (i < raw.length) {
    if (math) {
      if (raw.startsWith(math.close, i)) {
        mathByStart[math.start] = raw.slice(math.bodyStart, i);
        // An indented closing line already belongs to its list/quote container.
        // Moving its fence to column zero opens a new math block after the list.
        if (math.flow && !/^[ \t>]*$/.test(text.slice(text.lastIndexOf('\n') + 1))) append(`\n${math.prefix}`, i, i);
        append(math.delimiter, i, i + math.close.length);
        i += math.close.length;
        math = null;
      } else if (math.table && raw[i] === '|') {
        // Protect the cell boundary. mathByStart preserves the original TeX,
        // including the distinction between | and the norm command \|.
        append('\\|', i, i + 1);
        i++;
      } else if (raw[i] === '$' || raw.startsWith('\\$', i)) {
        // Keep currency inside explicit TeX from closing the normalized fence.
        const width = raw[i] === '$' ? 1 : 2;
        append('\\textdollar', i, i + width);
        i += width;
      } else if (raw[i] === '\\' && i + 1 < raw.length) {
        append(raw.slice(i, i + 2), i);
        i += 2;
      } else {
        append(raw[i]!, i++);
      }
      continue;
    }

    const char = raw[i]!;
    if (char === '`' || char === '~') {
      let end = i + 1;
      while (raw[end] === char) end++;
      const marker = raw.slice(i, end);
      const lineStart = raw.lastIndexOf('\n', i - 1) + 1;
      if (marker.length >= 3 && /^[ \t>]*$/.test(raw.slice(lineStart, i))) {
        const headerEnd = raw.indexOf('\n', end);
        const closing = new RegExp(`^[ \\t>]*${char === '`' ? '`' : '~'}{${marker.length},}[ \\t]*(?=\\r?$)`, 'gm');
        closing.lastIndex = headerEnd < 0 ? raw.length : headerEnd + 1;
        const match = closing.exec(raw);
        const stop = match ? match.index + match[0].length : raw.length;
        append(raw.slice(i, stop), i);
        i = stop;
        continue;
      }
      if (char === '`') {
        let close = raw.indexOf(marker, end);
        while (close >= 0 && (raw[close - 1] === '`' || raw[close + marker.length] === '`')) close = raw.indexOf(marker, close + marker.length);
        if (close >= 0) {
          append(raw.slice(i, close + marker.length), i);
          i = close + marker.length;
          continue;
        }
      }
      append(marker, i);
      i = end;
      continue;
    }
    if (char === '\\') {
      const next = raw[i + 1];
      if ((next === '(' || next === '[') && findClose(next === '(' ? '\\)' : '\\]', i + 2) >= 0) {
        const delimiter = next === '(' ? '$' : '$$';
        math = openMath(next === '(' ? '\\)' : '\\]', delimiter, i, i + 2);
      } else {
        if (next === '(' || next === '[') append('\\', i, i);
        append(raw.slice(i, i + 2), i);
      }
      i += 2;
      continue;
    }
    if (char === '$') {
      if (raw[i + 1] === '$' && findClose('$$', i + 2) >= 0) {
        math = openMath('$$', '$$', i, i + 2);
        i += 2;
      } else {
        append('\\', i, i);
        append('$', i, i + 1);
        i++;
      }
      continue;
    }
    append(char, i);
    i++;
  }

  return { text, mathByStart, sourceOffsets };
}
