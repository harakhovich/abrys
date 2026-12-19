import { expect, test } from 'bun:test';
import { estimateThreadTokens } from '../../src/context/tokens';

const user = { id: 'user', threadId: 'main', content: '1234567', isActiveVersion: true };
const assistant = { id: 'reply', threadId: 'main', content: '12345678901234', isActiveVersion: true };

test('counts the current conversation once, excluding other threads, old versions and API usage', () => {
  const messages = [user, { ...assistant, promptTokens: 5000, completionTokens: 1000 },
    { ...assistant, id: 'old', isActiveVersion: false }, { ...assistant, id: 'side', threadId: 'side' }];
  expect(estimateThreadTokens(messages, 'main')).toBe(6);
  expect(estimateThreadTokens(messages, 'side')).toBe(4);
  expect(estimateThreadTokens(messages, 'missing')).toBe(0);
  expect(estimateThreadTokens([], 'main')).toBe(0);
});

test('replaces the stored streamed message with the visible preview without counting it twice', () => {
  const messages = [user, assistant];
  expect(estimateThreadTokens(messages, 'main', { messageId: 'reply', text: '' })).toBe(2);
  expect(estimateThreadTokens(messages, 'main', { messageId: 'reply', text: '1234567' })).toBe(4);
  expect(estimateThreadTokens(messages, 'main', { messageId: 'side', text: 'Unrelated' })).toBe(6);
  expect(estimateThreadTokens(messages, 'main')).toBe(6);
});

test('recalculates the selected version instead of accumulating regenerated answers', () => {
  const old = { ...assistant, isActiveVersion: false };
  const next = { ...assistant, id: 'next', content: '1234567' };
  expect(estimateThreadTokens([user, old, next], 'main')).toBe(4);
  expect(estimateThreadTokens([user, { ...old, isActiveVersion: true }, { ...next, isActiveVersion: false }], 'main')).toBe(6);
});
