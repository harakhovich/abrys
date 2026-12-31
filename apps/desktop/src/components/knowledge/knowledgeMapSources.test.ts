import type { KnowledgeSourceRef } from '@abrys/core';
import { describe, expect, it } from 'vitest';
import {
  isKnowledgeSpan,
  knowledgeSourceLocator,
  knowledgeSourceOpenRequest,
  sameKnowledgeSourceRef,
  structuralKnowledgeSourceResolution,
} from './knowledgeMapSources';

const messageRef: KnowledgeSourceRef = {
  kind: 'message',
  chatId: 'chat-a',
  threadId: 'thread-a',
  messageId: 'message-a-1',
  version: 'v2',
  span: { start: 0, end: 42 },
};

const passageRef: KnowledgeSourceRef = {
  kind: 'passage',
  materialId: 'material-1',
  version: 'm1',
  page: 3,
  span: { start: 4, end: 20 },
};

describe('knowledgeSourceLocator', () => {
  it('keeps chat, thread, message, and span for a message ref', () => {
    expect(knowledgeSourceLocator(messageRef)).toEqual({
      kind: 'message',
      chatId: 'chat-a',
      threadId: 'thread-a',
      messageId: 'message-a-1',
      span: { start: 0, end: 42 },
    });
  });

  it('keeps material, page, and span for a passage ref', () => {
    expect(knowledgeSourceLocator(passageRef)).toEqual({
      kind: 'passage',
      materialId: 'material-1',
      page: 3,
      span: { start: 4, end: 20 },
    });
  });

  it('rejects a message ref without a chat', () => {
    expect(
      knowledgeSourceLocator({ kind: 'message', chatId: null, threadId: 't', messageId: 'm', version: 'v' }),
    ).toBeNull();
  });

  it('rejects a bad span and a non-positive page', () => {
    expect(
      knowledgeSourceLocator({
        kind: 'message',
        chatId: 'c',
        threadId: 't',
        messageId: 'm',
        version: 'v',
        span: { start: 5, end: 5 },
      }),
    ).toBeNull();
    expect(knowledgeSourceLocator({ ...passageRef, page: 0 })).toBeNull();
    expect(isKnowledgeSpan({ start: -1, end: 2 })).toBe(false);
    expect(isKnowledgeSpan({ start: 0, end: 1 })).toBe(true);
  });

  it('returns a copy of the span', () => {
    const locator = knowledgeSourceLocator(messageRef);
    expect(locator?.kind === 'message' ? locator.span : undefined).toEqual({ start: 0, end: 42 });
    expect(locator?.kind === 'message' ? locator.span : undefined).not.toBe(messageRef.span);
  });
});

describe('structuralKnowledgeSourceResolution', () => {
  it('is available for a locator and unavailable without one', () => {
    expect(structuralKnowledgeSourceResolution(passageRef)).toEqual({ status: 'available', text: '' });
    expect(
      structuralKnowledgeSourceResolution({ kind: 'message', chatId: null, threadId: 't', messageId: 'm', version: 'v' }),
    ).toEqual({ status: 'unavailable' });
  });
});

describe('knowledgeSourceOpenRequest and sameKnowledgeSourceRef', () => {
  it('builds an open request that preserves the full ref', () => {
    expect(knowledgeSourceOpenRequest('project-1', messageRef)).toEqual({
      projectId: 'project-1',
      ref: messageRef,
      locator: {
        kind: 'message',
        chatId: 'chat-a',
        threadId: 'thread-a',
        messageId: 'message-a-1',
        span: { start: 0, end: 42 },
      },
    });
    expect(
      knowledgeSourceOpenRequest('project-1', {
        kind: 'message',
        chatId: null,
        threadId: 't',
        messageId: 'm',
        version: 'v',
      }),
    ).toBeNull();
  });

  it('compares refs by kind and every locator field', () => {
    expect(sameKnowledgeSourceRef(messageRef, { ...messageRef })).toBe(true);
    expect(sameKnowledgeSourceRef(messageRef, { ...messageRef, version: 'v3' })).toBe(false);
    expect(sameKnowledgeSourceRef(messageRef, passageRef)).toBe(false);
    expect(sameKnowledgeSourceRef(passageRef, { ...passageRef, span: { start: 4, end: 21 } })).toBe(false);
  });
});
