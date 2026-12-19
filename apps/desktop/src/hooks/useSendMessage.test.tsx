import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SendEvent } from '@abrys/core';
import { useStreaming } from '../stores/streaming';
import { useSendMessage } from './useSendMessage';

const send = vi.fn();
const regenerate = vi.fn();
const edit = vi.fn();
const nameConversation = vi.fn();
vi.mock('../app', () => ({ ctx: {}, nameConversation: (...args: unknown[]) => nameConversation(...args) }));
vi.mock('@abrys/core', () => ({
  sendMessage: (...args: unknown[]) => send(...args),
  regenerate: (...args: unknown[]) => regenerate(...args),
  editUserMessage: (...args: unknown[]) => edit(...args),
}));

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

function open(threadId = 'thread') {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useSendMessage('chat', threadId), { wrapper });
}

beforeEach(() => {
  useStreaming.setState({ byThread: {} });
  send.mockReset();
  regenerate.mockReset();
  edit.mockReset();
  nameConversation.mockReset().mockResolvedValue(false);
});
afterEach(cleanup);

it('rejects same-tick duplicate sends before the first database operation finishes', async () => {
  const pending = gate();
  send.mockImplementation(async function* (): AsyncGenerator<SendEvent> {
    await pending.promise;
  });
  const hook = open();
  let first!: Promise<void>;
  act(() => {
    first = hook.result.current.send('first');
    void hook.result.current.send('duplicate');
  });
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(hook.result.current.isWaitingForResponse).toBe(true);
  expect(useStreaming.getState().byThread.thread?.messageId).toBeNull();
  await act(async () => { pending.resolve(); await first; });
  await waitFor(() => expect(hook.result.current.isSending).toBe(false));
  expect(hook.result.current.isWaitingForResponse).toBe(false);
});

it('keeps the request locked across navigation and allows the next send after completion', async () => {
  const pending = gate();
  send.mockImplementation(async function* (): AsyncGenerator<SendEvent> { await pending.promise; });
  const firstPage = open();
  let request!: Promise<void>;
  act(() => { request = firstPage.result.current.send('first'); });
  firstPage.unmount();
  const returnedPage = open();
  expect(returnedPage.result.current.isSending).toBe(true);
  expect(returnedPage.result.current.isWaitingForResponse).toBe(true);
  await act(async () => { await returnedPage.result.current.send('duplicate'); });
  expect(send).toHaveBeenCalledOnce();
  await act(async () => { pending.resolve(); await request; });
  await act(async () => { await returnedPage.result.current.send('next'); });
  expect(send).toHaveBeenCalledTimes(2);
});

it('releases the lock after an error so a retry is possible', async () => {
  send.mockImplementation(async function* (): AsyncGenerator<SendEvent> {
    yield { type: 'error', error: { code: 'rate_limit', message: 'busy', retryable: true } };
  });
  const hook = open();
  await act(async () => { await hook.result.current.send('first'); });
  expect(useStreaming.getState().byThread.thread).toBeUndefined();
  expect(hook.result.current.isWaitingForResponse).toBe(false);
  await act(async () => { await hook.result.current.send('retry'); });
  expect(send).toHaveBeenCalledTimes(2);
});

it('can stop a request before started and releases it only after cancellation finishes', async () => {
  send.mockImplementation(async function* (_ctx: unknown, { signal }: { signal: AbortSignal }): AsyncGenerator<SendEvent> {
    await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
  });
  const hook = open();
  let request!: Promise<void>;
  act(() => { request = hook.result.current.send('first'); });
  await waitFor(() => expect(hook.result.current.isSending).toBe(true));
  act(() => hook.result.current.stop());
  expect(hook.result.current.isWaitingForResponse).toBe(false);
  await act(async () => { await request; });
  expect(useStreaming.getState().byThread.thread).toBeUndefined();
});

it('blocks send, edit and regenerate while another operation owns the thread', async () => {
  const pending = gate();
  regenerate.mockImplementation(async function* (): AsyncGenerator<SendEvent> { await pending.promise; });
  const hook = open();
  let request!: Promise<void>;
  act(() => { request = hook.result.current.regenerate('reply'); });
  await act(async () => {
    await hook.result.current.send('duplicate');
    await hook.result.current.edit('user', 'changed');
    await hook.result.current.regenerate('reply');
  });
  expect(regenerate).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
  expect(edit).not.toHaveBeenCalled();
  await act(async () => { pending.resolve(); await request; });
});

it('waits for the last streamed text to finish displaying before accepting another send', async () => {
  send.mockImplementation(async function* (): AsyncGenerator<SendEvent> {
    yield { type: 'started', userMessageId: 'user', assistantMessageId: 'reply', threadId: 'thread' };
    yield { type: 'delta', text: 'A reply with several display ticks' };
    yield { type: 'done', messageId: 'reply', finishReason: 'stop' };
  });
  const hook = open();
  let request!: Promise<void>;
  act(() => { request = hook.result.current.send('first'); });
  await waitFor(() => expect(hook.result.current.streamingText?.length).toBeGreaterThan(0));
  expect(hook.result.current.isSending).toBe(true);
  expect(hook.result.current.isWaitingForResponse).toBe(false);
  await act(async () => { await hook.result.current.send('duplicate'); });
  expect(send).toHaveBeenCalledOnce();
  await act(async () => { await request; });
  expect(useStreaming.getState().byThread.thread).toBeUndefined();
});

it('keeps the waiting state through whitespace until actual response text is visible', async () => {
  const content = gate();
  const completion = gate();
  send.mockImplementation(async function* (): AsyncGenerator<SendEvent> {
    yield { type: 'started', userMessageId: 'user', assistantMessageId: 'reply', threadId: 'thread' };
    yield { type: 'delta', text: ' \n ' };
    await content.promise;
    yield { type: 'delta', text: 'Answer' };
    await completion.promise;
  });
  const hook = open();
  let request!: Promise<void>;
  act(() => { request = hook.result.current.send('question'); });
  await waitFor(() => expect(hook.result.current.streamingText).toBe(' \n '));
  expect(hook.result.current.isWaitingForResponse).toBe(true);
  act(() => content.resolve());
  await waitFor(() => expect(hook.result.current.streamingText).toContain('Ans'));
  expect(hook.result.current.isWaitingForResponse).toBe(false);
  expect(hook.result.current.isSending).toBe(true);
  await act(async () => { completion.resolve(); await request; });
});

it('keeps one turn busy through search and generation without leaking its state to another thread', async () => {
  const searchDone = gate();
  const answerDone = gate();
  send.mockImplementation(async function* (): AsyncGenerator<SendEvent> {
    yield { type: 'started', userMessageId: 'user', assistantMessageId: 'reply', threadId: 'thread' };
    yield { type: 'phase', phase: 'searching' };
    await searchDone.promise;
    yield { type: 'sources', sources: [{ title: 'Docs', url: 'https://example.com/', snippet: 'text' }] };
    yield { type: 'phase', phase: 'generating' };
    await answerDone.promise;
    yield { type: 'delta', text: 'Answer' };
    yield { type: 'done', messageId: 'reply', finishReason: 'stop' };
  });
  const main = open();
  const side = open('side');
  let request!: Promise<void>;
  act(() => { request = main.result.current.send('search'); });
  await waitFor(() => expect(main.result.current.searchPhase).toBe('searching'));
  expect(side.result.current.searchPhase).toBeNull();
  expect(side.result.current.searchSources).toEqual([]);
  await act(async () => { await main.result.current.send('duplicate'); });
  expect(send).toHaveBeenCalledOnce();
  act(() => searchDone.resolve());
  await waitFor(() => expect(main.result.current.searchPhase).toBe('generating'));
  expect(main.result.current.isSending).toBe(true);
  expect(main.result.current.searchSources).toHaveLength(1);
  await act(async () => { answerDone.resolve(); await request; });
  await waitFor(() => expect(main.result.current.isSending).toBe(false));
});

it('ignores tool-state updates delivered after cancellation', async () => {
  send.mockImplementation(async function* (_ctx: unknown, { signal }: { signal: AbortSignal }): AsyncGenerator<SendEvent> {
    yield { type: 'started', userMessageId: 'user', assistantMessageId: 'reply', threadId: 'thread' };
    yield { type: 'phase', phase: 'searching' };
    await new Promise<void>((done) => signal.addEventListener('abort', () => done(), { once: true }));
    yield { type: 'sources', sources: [{ title: 'late', url: 'https://example.com/', snippet: 'late' }] };
    yield { type: 'phase', phase: 'generating' };
  });
  const hook = open();
  let request!: Promise<void>;
  act(() => { request = hook.result.current.send('search'); });
  await waitFor(() => expect(hook.result.current.searchPhase).toBe('searching'));
  await act(async () => { hook.result.current.stop(); await request; });
  expect(hook.result.current.searchPhase).toBeNull();
  expect(hook.result.current.searchSources).toEqual([]);
  await waitFor(() => expect(hook.result.current.isSending).toBe(false));
});

it('keeps the document progress visible while buffered text from the previous tool round is revealed', async () => {
  const toolDone = gate();
  const answerReady = gate();
  send.mockImplementation(async function* (): AsyncGenerator<SendEvent> {
    yield { type: 'started', userMessageId: 'user', assistantMessageId: 'reply', threadId: 'thread' };
    yield { type: 'delta', text: 'Checking the contract.' };
    yield { type: 'phase', phase: 'reading_document' };
    await toolDone.promise;
    yield { type: 'delta', text: '\n\n' };
    yield { type: 'phase', phase: 'generating' };
    await answerReady.promise;
    yield { type: 'phase', phase: null };
    yield { type: 'delta', text: 'Answer' };
    yield { type: 'done', messageId: 'reply', finishReason: 'stop' };
  });
  const hook = open();
  let request!: Promise<void>;
  act(() => { request = hook.result.current.send('Explain the payment process'); });
  await waitFor(() => expect(hook.result.current.searchPhase).toBe('reading_document'));
  act(() => toolDone.resolve());
  await waitFor(() => expect(hook.result.current.streamingText).toBe('Checking the contract.\n\n'));
  expect(hook.result.current.searchPhase).toBe('generating');
  expect(hook.result.current.isSending).toBe(true);
  await act(async () => { answerReady.resolve(); await request; });
  expect(hook.result.current.searchPhase).toBeNull();
});

it('passes book-search progress through the shared streaming seam', async () => {
  const ready = gate();
  const reading = gate();
  send.mockImplementation(async function* (): AsyncGenerator<SendEvent> {
    yield { type: 'started', userMessageId: 'user', assistantMessageId: 'reply', threadId: 'thread' };
    yield { type: 'phase', phase: 'searching_document' };
    await ready.promise;
    yield { type: 'phase', phase: 'reading_document' };
    await reading.promise;
    yield { type: 'done', messageId: 'reply', finishReason: 'stop' };
  });
  const hook = open();
  let request!: Promise<void>;
  act(() => { request = hook.result.current.send('Find this in the book'); });
  await waitFor(() => expect(hook.result.current.searchPhase).toBe('searching_document'));
  act(() => ready.resolve());
  await waitFor(() => expect(hook.result.current.searchPhase).toBe('reading_document'));
  act(() => reading.resolve());
  await act(async () => { await request; });
  expect(hook.result.current.searchPhase).toBeNull();
});

it('releases the composer while the topic title is still being generated', async () => {
  const title = gate();
  nameConversation.mockImplementation(() => title.promise.then(() => false));
  send.mockImplementation(async function* (): AsyncGenerator<SendEvent> {
    yield { type: 'done', messageId: 'reply', finishReason: 'stop' };
  });
  const hook = open();
  await act(async () => { await hook.result.current.send('Explain the substitution'); });
  expect(nameConversation).toHaveBeenCalledWith('chat');
  await waitFor(() => expect(hook.result.current.isSending).toBe(false));
  await act(async () => { title.resolve(); });
});
