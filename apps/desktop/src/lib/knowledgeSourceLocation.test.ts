import { describe, expect, it } from 'vitest';
import { knowledgeSourceLocation } from './knowledgeSourceLocation';

describe('knowledgeSourceLocation', () => {
  it('opens a message on the chat route with thread and message', () => {
    expect(
      knowledgeSourceLocation('project-1', {
        kind: 'message',
        chatId: 'chat-a',
        threadId: 'thread-a',
        messageId: 'message-a-1',
        span: { start: 0, end: 42 },
      }),
    ).toEqual({
      kind: 'message',
      to: '/chats/$chatId',
      params: { chatId: 'chat-a' },
      search: { threadId: 'thread-a', messageId: 'message-a-1' },
    });
  });

  it('opens a passage on the existing reader route', () => {
    expect(
      knowledgeSourceLocation('project-1', {
        kind: 'passage',
        materialId: 'material-1',
        page: 3,
        span: { start: 4, end: 20 },
      }),
    ).toEqual({
      kind: 'passage',
      to: '/projects/$projectId/read/$materialId',
      params: { projectId: 'project-1', materialId: 'material-1' },
      search: {},
    });
  });
});
