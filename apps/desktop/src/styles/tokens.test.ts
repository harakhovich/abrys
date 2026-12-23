import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vitest runs from the package root, so the stylesheet is resolved from cwd.
const css = readFileSync(join(process.cwd(), 'src', 'styles', 'tokens.css'), 'utf8');

function token(name: string): string {
  const match = css.match(new RegExp(`--${name}:\\s*([^;]+);`));
  if (!match?.[1]) throw new Error(`missing token --${name}`);
  return match[1].trim();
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
  it('keeps the primary button label at 4.5:1 or better', () => {
    // The primary button paints --accent-fg text on --btn-bg. The tokens are
    // theme-invariant because the accent is the same in both themes.
    expect(contrast(token('btn-bg'), token('accent-fg'))).toBeGreaterThanOrEqual(4.5);
  });
});