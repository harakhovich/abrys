import { quotation, selectionPage, type DocumentDraft } from '@abrys/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { discussionMessages, reader, selectProjectModel } from '../../app';
import { useSendMessage } from '../../hooks/useSendMessage';
import { useSession } from '../../session';
import { ThreadFrame } from '../ThreadFrame';
import { Button } from '../ui/button';

export function BookPanel({
  draft,
  focusMessageId,
  saved,
  text,
  onText,
  onClose,
  onBack,
  onRemove,
  removing,
  removeFailed,
  onReselect,
  missing,
}: {
  draft: DocumentDraft;
  focusMessageId?: string | undefined;
  saved: boolean;
  text: string;
  onText: (value: string) => void;
  onClose: () => void;
  onBack?: () => void;
  onRemove: () => void;
  removing: boolean;
  removeFailed: boolean;
  onReselect: () => void;
  missing: boolean;
}) {
  const { t } = useSession();
  const client = useQueryClient();
  const { id, projectId, materialId, selection } = draft;
  const live = useSendMessage('', id);
  const input = useRef<HTMLTextAreaElement>(null);
  const panel = useRef<HTMLElement>(null);
  const focused = useRef<string | null>(null);
  useEffect(() => {
    if (!focusMessageId) input.current?.focus();
  }, [id, focusMessageId]);
  const api = reader(projectId, materialId);
  const messages = useQuery({ queryKey: ['messages', id], queryFn: () => discussionMessages(id) });
  useLayoutEffect(() => {
    if (!focusMessageId || !messages.data || focused.current === focusMessageId) return;
    const message = panel.current?.querySelector(`[data-message-id="${CSS.escape(focusMessageId)}"]`);
    if (message) {
      message.scrollIntoView({ block: 'center' });
      focused.current = focusMessageId;
    }
  }, [focusMessageId, messages.data]);
  const vision = useQuery({
    queryKey: ['vision', projectId],
    queryFn: api.vision,
    enabled: selection.type === 'region',
    retry: false,
  });
  const blocked = selection.type === 'region' && !vision.data;
  const submit = () => {
    if (!text.trim() || live.isBusy(id) || blocked || (missing && !saved)) return;
    void live.sendTo(
      {
        chatId: '',
        threadId: id,
        ...(!saved && !messages.data?.length ? { document: draft } : {}),
        onStarted: () => onText(''),
      },
      text.trim(),
    );
  };
  return (
    <ThreadFrame
      panel={panel}
      onClose={onClose}
      breadcrumbs={[t('reader.page') + ' ' + selectionPage(selection)]}
      {...(onBack ? { onBack } : {})}
      {...(saved ? { onDelete: onRemove } : {})}
      deleteDisabled={removing || live.isSending}
      deleteFailed={removeFailed}
      preview={
        <>
          {missing && <p role="status">{t('reader.missing')}</p>}
          {selection.type === 'text' ? (
            <blockquote>{quotation(selection)}</blockquote>
          ) : (
            <>
              <img className="book-preview" src={selection.image} alt={t('reader.region')} />
              {!saved && (
                <Button variant="ghost" onClick={onReselect}>
                  {t('reader.reselect')}
                </Button>
              )}
            </>
          )}
        </>
      }
      conversation={{
        chatId: '',
        threadId: id,
        messages: messages.data,
        live,
        preparing: false,
        submissionError: messages.isError,
        onThread: () => undefined,
        composer: {
          text,
          onTextChange: onText,
          onSubmit: submit,
          inputRef: input,
          disabled: blocked,
          children: blocked ? <p role="status">{t('reader.noVision')}</p> : null,
          model: {
            chatId: '',
            isDraft: true,
            role: 'thread',
            draftProjectId: projectId,
            onProjectModelChange: async (ref) => {
              await selectProjectModel(projectId, ref, 'thread');
              await Promise.all(
                ['project', 'vision'].map((key) => client.invalidateQueries({ queryKey: [key, projectId] })),
              );
            },
          },
        },
      }}
    />
  );
}
