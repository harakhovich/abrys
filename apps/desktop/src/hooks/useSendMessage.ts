import { editUserMessage, regenerate, sendMessage, type DocumentDraft, type SendEvent } from '@abrys/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ctx, nameConversation } from '../app';
import { useStreaming } from '../stores/streaming';
import { textReveal } from './textReveal';

type Action = { type: 'send'; text: string } | { type: 'regenerate'; messageId: string } | { type: 'edit'; messageId: string; text: string };
type Target = { document?: DocumentDraft; onStarted?: () => void; chatId: string; threadId: string };

export function useSendMessage(chatId = '', threadId = '') {
  const queryClient = useQueryClient();
  const streaming = useStreaming();

  const mutation = useMutation({
    mutationFn: async ({ action, chatId, threadId, controller, document, onStarted }: Target & { action: Action; controller: AbortController }) => {
      const reveal = textReveal((text) => streaming.append(threadId, text), controller.signal);
      const events: AsyncIterable<SendEvent> = action.type === 'send'
        ? sendMessage(ctx, { ...(document ? {document} : {}), chatId, threadId, text: action.text, signal: controller.signal })
        : action.type === 'regenerate'
          ? regenerate(ctx, { messageId: action.messageId, signal: controller.signal })
          : editUserMessage(ctx, { messageId: action.messageId, text: action.text, signal: controller.signal });
      let failed = false;
      try {
        for await (const ev of events) {
          if (ev.type === 'started') {
            onStarted?.();
            if (document) void queryClient.invalidateQueries({queryKey:["discussions"]});
            streaming.start(threadId, ev.assistantMessageId, controller);
            void queryClient.invalidateQueries({ queryKey: ['messages', threadId] });
          } else if (ev.type === 'delta') {
            reveal.push(ev.text);
          } else if (ev.type === 'phase') {
            streaming.searchState(threadId, controller, { phase: ev.phase });
          } else if (ev.type === 'search_notice') {
            streaming.searchState(threadId, controller, { notice: ev.notice });
          } else if (ev.type === 'sources') {
            streaming.searchState(threadId, controller, { sources: ev.sources });
          } else if (ev.type === 'done' && ev.finishReason === 'stop' && chatId && action.type === 'send') {
            void nameConversation(chatId).then(async (changed) => {
              if (changed) await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['chat', chatId] }),
                queryClient.invalidateQueries({ queryKey: ['chats'] }),
              ]);
            }).catch(() => undefined);
          } else if (ev.type === 'error') {
            throw ev.error;
          }
        }
      } catch (error) {
        failed = true;
        streaming.settle(threadId, controller);
        throw error;
      } finally {
        await reveal.finish(failed);
        streaming.settle(threadId, controller);
      }
    },
    onSettled: async (_data, _error, { threadId, chatId, controller }) => {
      try {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['messages', threadId] }),
          queryClient.invalidateQueries({ queryKey: ['chats'] }),
          queryClient.invalidateQueries({ queryKey: ['chat', chatId] }),
          queryClient.invalidateQueries({ queryKey: ['threads', chatId] }),
          queryClient.invalidateQueries({ queryKey: ['counts'] }),
          queryClient.invalidateQueries({ queryKey: ['chat-threads', chatId] }),
        ]);
      } finally {
        streaming.finish(threadId, controller);
      }
    },
  });

  function run(target: Target, action: Action): Promise<void> {
    const controller = new AbortController();
    // Acquire synchronously, before SQLite/React can yield. The store survives
    // navigation and is shared by every composer for this thread.
    if (!useStreaming.getState().acquire(target.threadId, controller)) return Promise.resolve();
    return mutation.mutateAsync({ ...target, action, controller }).catch(() => undefined);
  }

  const live = streaming.byThread[threadId];
  return {
    send: (text: string) => run({ chatId, threadId }, { type: 'send', text }),
    sendTo: (target: Target, text: string) => run(target, { type: 'send', text }),
    regenerate: (messageId: string) => run({ chatId, threadId }, { type: 'regenerate', messageId }),
    edit: (messageId: string, text: string) => run({ chatId, threadId }, { type: 'edit', messageId, text }),
    isBusy: (id: string) => Boolean(useStreaming.getState().byThread[id]),
    isSending: mutation.isPending || Boolean(live),
    isWaitingForResponse: live?.waitingForResponse ?? false,
    searchPhase: live?.phase ?? null,
    searchNotice: live?.notice ?? null,
    searchSources: live?.sources ?? [],
    error: mutation.error,
    stop: () => {
      if (!live) return;
      streaming.settle(threadId, live.controller);
      live.controller.abort();
    },
    streamingText: live?.text ?? null,
    streamingMessageId: live?.messageId ?? null,
  };
}
