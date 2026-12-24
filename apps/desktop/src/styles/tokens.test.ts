import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vitest runs from the package root, so the stylesheet is resolved from cwd.
const css = readFileSync(join(process.cwd(), 'src', 'styles', 'tokens.css'), 'utf8');

function token(scope: string, name: string): string | undefined {
  const match = scope.match(new RegExp(`--${name}:\\s*([^;]+);`));
  return match?.[1]?.trim();
}

function channel(hex: string, start: number): number {
  const value = parseInt(hex.slice(start, start + 2), 16) / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
}

function contrast(a: string, b: string): number {
  const high = Math.max(luminance(a), luminance(b));
  const low = Math.min(luminance(a), luminance(b));
  return (high + 0.05) / (low + 0.05);
}

describe('button text contrast', () => {
  it('keeps the primary button label at 4.5:1 or better in each theme', () => {
    const [base, ...themes] = Array.from(css.matchAll(/:root[^{]*\{([^{}]*)\}/g), (match) => match[1]!);
    if (!base) throw new Error('Missing base tokens');
    const baseFill = token(base, 'btn-bg');
    const baseLabel = token(base, 'accent-fg');
    if (!baseFill || !baseLabel) throw new Error('Missing base button colors');
    expect(contrast(baseFill, baseLabel)).toBeGreaterThanOrEqual(4.5);
    for (const theme of themes) {
      expect(contrast(token(theme, 'btn-bg') ?? baseFill, token(theme, 'accent-fg') ?? baseLabel)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
