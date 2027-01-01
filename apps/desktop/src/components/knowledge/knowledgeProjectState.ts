import type { KnowledgeErrorCode } from '@abrys/core';

type ErrorCode = KnowledgeErrorCode | 'unexpected' | 'no-consent';
type Phase = 'empty' | 'waiting' | 'processing' | 'ready' | 'error';

export function knowledgeProjectState(input: Readonly<{
  processing: boolean;
  hasContent: boolean;
  waiting: boolean;
  error?: ErrorCode | null | undefined;
}>): Readonly<{ phase: Phase; showContent: boolean }> {
  const { processing, error, hasContent, waiting } = input;
  return {
    phase: processing ? 'processing' : error ? 'error' : hasContent ? 'ready' : waiting ? 'waiting' : 'empty',
    showContent: hasContent,
  };
}

export function knowledgeProjectError(code: ErrorCode, provider?: string) {
  if (code === 'no-consent') return {
    message: 'knowledgeState.backgroundOff', action: 'allow', secondary: 'update', details: false,
  } as const;
  if (code === 'unavailable') return {
    message: provider ? 'knowledgeState.modelUnavailableAt' : 'knowledgeState.modelUnavailable',
    action: 'retry', details: false,
  } as const;
  if (code === 'unexpected') return {
    message: 'knowledgeState.unexpected', action: 'retry', details: true,
  } as const;
  return { message: `knowledgeActions.error.${code}`, action: 'retry', details: false } as const;
}
