import { describe, expect, it } from 'bun:test';
import { extractTexFormulas } from '../../src/render/texPreview';

describe('TeX fence preview', () => {
  it('extracts formulas from a document without treating the preamble or comments as math', () => {
    const source = String.raw`\documentclass{article}
% $ignored$ and \[ignored\]
\begin{document}
For $x_i$ we have \[\sum_i x_i = 1\]. Also \(y^2\) and $$z^2$$.
\end{document}`;
    const formulas = extractTexFormulas(source);
    expect(formulas.map(({ tex, display }) => [tex, display])).toEqual([
      ['x_i', false], [String.raw`\sum_i x_i = 1`, true], ['y^2', false], ['z^2', true],
    ]);
    for (const formula of formulas) expect(source.slice(formula.start, formula.end)).toBe(formula.tex);
  });

  it('ignores escaped dollars and leaves incomplete formulas as source', () => {
    expect(extractTexFormulas(String.raw`Price \$10; $x + \$1$; \[unfinished`)).toEqual([
      { tex: String.raw`x + \$1`, display: false, start: 13, end: 20 },
    ]);
    expect(extractTexFormulas(String.raw`\documentclass{article}\begin{document}No math\end{document}`)).toEqual([]);
    expect(extractTexFormulas(String.raw`\[unfinished $x$`)).toEqual([]);
  });
});
