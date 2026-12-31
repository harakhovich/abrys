import { describe, expect, it } from 'vitest';
import { scheduleKnowledgeChange } from './knowledgeScheduler';

describe('knowledge map timing', () => {
  it('coalesces updates after 90 seconds of quiet and caps the wait at 10 minutes', () => {
    const first = scheduleKnowledgeChange(undefined, 0, false);
    expect(first.dueAt).toBe(90_000);
    const second = scheduleKnowledgeChange(first, 80_000, false);
    expect(second.dueAt).toBe(170_000);
    expect(scheduleKnowledgeChange(second, 580_000, false).dueAt).toBe(600_000);
  });

  it('does not reset a pending retry or restart a paused operation', () => {
    const first = { firstAt: 0, dueAt: 120_000, failures: 1, generation: 1 };
    expect(scheduleKnowledgeChange(first, 100_000, true)).toEqual({ ...first, generation: 2 });
    expect(scheduleKnowledgeChange({ ...first, failures: 2 }, 100_000, false).dueAt).toBe(Infinity);
  });
});
