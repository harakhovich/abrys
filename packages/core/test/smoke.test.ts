import { expect, test } from 'bun:test';
import { version } from '../src/index';

test('core version is set', () => {
  expect(version).toBe('0.1.0');
});
