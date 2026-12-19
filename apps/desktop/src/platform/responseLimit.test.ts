import { expect, test } from 'vitest';
import { parseResponseTokenLimit } from './responseLimit';

test('empty environment configuration means no application limit', () => {
  for (const value of [undefined, '', '  ']) expect(parseResponseTokenLimit(value)).toBeUndefined();
  expect(parseResponseTokenLimit(' 8192 ')).toBe(8192);
});

test('invalid environment limits fail explicitly instead of sending zero or NaN', () => {
  for (const value of ['0', '-1', '1.5', 'NaN', 'Infinity', '1e3', '9007199254740992']) {
    expect(() => parseResponseTokenLimit(value)).toThrow('LLM_MAX_OUTPUT_TOKENS');
  }
});
