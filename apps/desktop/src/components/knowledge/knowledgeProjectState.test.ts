import { describe, expect, it } from 'vitest';
import { knowledgeProjectError, knowledgeProjectState } from './knowledgeProjectState';

describe('Project knowledge state', () => {
  it.each([
    ['empty', false, false, false, null],
    ['waiting', false, false, true, null],
    ['processing', true, true, true, 'unexpected'],
    ['ready', false, true, false, null],
    ['error', false, true, false, 'output-limit'],
  ] as const)('selects %s and keeps existing content', (phase, processing, hasContent, waiting, error) => {
    expect(knowledgeProjectState({ processing, hasContent, waiting, error })).toEqual({ phase, showContent: hasContent });
  });

  it.each([
    ['cancelled', 'knowledgeActions.error.cancelled'],
    ['conflict', 'knowledgeActions.error.conflict'],
    ['invalid-output', 'knowledgeActions.error.invalid-output'],
    ['output-limit', 'knowledgeActions.error.output-limit'],
    ['source-unavailable', 'knowledgeActions.error.source-unavailable'],
    ['corrupt-data', 'knowledgeActions.error.corrupt-data'],
    ['unavailable', 'knowledgeState.modelUnavailableAt'],
    ['unexpected', 'knowledgeState.unexpected'],
  ] as const)('offers a retry for %s with the right reason', (code, message) => {
    expect(knowledgeProjectError(code, 'Example')).toMatchObject({ message, action: 'retry', details: code === 'unexpected' });
  });

  it('offers consent and an immediate update for disabled background processing', () => {
    expect(knowledgeProjectError('no-consent')).toMatchObject({ message: 'knowledgeState.backgroundOff', action: 'allow', secondary: 'update' });
  });
});
