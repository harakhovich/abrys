// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { sanitizeSvg } from './sanitizeSvg';

describe('diagram SVG boundary', () => {
  it('keeps local geometry and markers while stripping executable and external content', () => {
    const result = sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><foreignObject><img src="https://example.com/a" /></foreignObject><image href="/external.png"/><path onload="alert(1)" marker-end="url(#arrow)" fill="url(https://example.com/fill)" d="M0,0L10,10"/><a href="javascript:alert(1)"><text>Label</text></a><style>@import "https://example.com/a.css";</style></svg>');
    expect(result).toContain('marker-end="url(#arrow)"');
    expect(result).toContain('M0,0L10,10');
    expect(result).not.toMatch(/<script|<foreignObject|<image|<a\s|onload|https:|javascript:|@import/);
  });
});
