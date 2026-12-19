import { expect, test } from 'bun:test';
import { version } from '@abrys/core';

test('cli sees the core version', () => {
  expect(version).toBe('0.1.0');
});
