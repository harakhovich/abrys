/** Split a SQL script into statements. Semicolons inside BEGIN…END (triggers) stay put. */
export function splitSql(script: string): string[] {
  const noComments = script.replace(/--[^\n]*/g, '');
  const parts: string[] = [];
  let buf = '';
  let quote: "'" | '"' | null = null;
  let beginDepth = 0;

  const flush = () => {
    const s = buf.trim();
    buf = '';
    if (s) parts.push(s);
  };

  for (let i = 0; i < noComments.length; i++) {
    const c = noComments[i]!;
    if (quote) {
      buf += c;
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      buf += c;
      continue;
    }
    if (c === ';' && beginDepth === 0) {
      flush();
      continue;
    }
    buf += c;
    if (/[A-Za-z]/.test(c) && (i === 0 || !/[A-Za-z0-9_]/.test(noComments[i - 1]!))) {
      const word = /^(BEGIN|END)\b/i.exec(noComments.slice(i));
      if (word?.[1]?.toUpperCase() === 'BEGIN') beginDepth++;
      else if (word?.[1]?.toUpperCase() === 'END') beginDepth = Math.max(0, beginDepth - 1);
    }
  }
  flush();
  return parts;
}
