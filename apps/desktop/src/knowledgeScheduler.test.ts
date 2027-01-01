import { describe, expect, it, vi } from 'vitest';
import type { KnowledgeMapUpdateResult } from '@abrys/core';
import { createKnowledgeScheduler, scheduleKnowledgeChange } from './knowledgeScheduler';

describe('knowledge map timing', () => {
  it('coalesces updates after 90 seconds of quiet and caps the wait at 10 minutes', () => {
    const first = scheduleKnowledgeChange(undefined, 0, false);
    expect(first.dueAt).toBe(90_000);
    const second = scheduleKnowledgeChange(first, 80_000, false);
    expect(second.dueAt).toBe(170_000);
    expect(scheduleKnowledgeChange(second, 580_000, false).dueAt).toBe(600_000);
  });

  it('preserves a pending retry and gives new work an attempt after exhaustion', () => {
    const first = { firstAt: 0, dueAt: 120_000, failures: 1, generation: 1 };
    expect(scheduleKnowledgeChange(first, 100_000, true)).toEqual({ ...first, generation: 2 });
    expect(scheduleKnowledgeChange({ ...first, dueAt: null, failures: 2 }, 100_000, false)).toEqual({
      firstAt: 100_000, dueAt: 190_000, failures: 0, generation: 2,
    });
  });
});

const current: KnowledgeMapUpdateResult = { status: 'up-to-date' };
const failure: KnowledgeMapUpdateResult = { status: 'error', error: { code: 'unavailable', message: 'Provider unavailable.', retryable: true } };
const partial: KnowledgeMapUpdateResult = { status: 'partial', batches: 1, graphRevision: 1 };

describe('knowledge map scheduler', () => {
  const projectId = 'project';

  it('stops unchanged failures, ignores display activity, and recovers for new work', async () => {
    vi.useFakeTimers();
    const background = vi.fn<() => Promise<KnowledgeMapUpdateResult>>().mockResolvedValue(failure);
    const scheduler = createKnowledgeScheduler({ main: true, now: Date.now, background, manual: async () => current });
    try {
      scheduler.recover([projectId]);
      await vi.advanceTimersByTimeAsync(30_001);
      expect(background).toHaveBeenCalledTimes(2);
      expect(scheduler.status(projectId)).toMatchObject({ failed: true, errorCode: 'unavailable' });
      scheduler.activate(projectId);
      scheduler.leaveChat(projectId);
      await vi.advanceTimersByTimeAsync(300_000);
      expect(background).toHaveBeenCalledTimes(2);

      background.mockResolvedValue(current);
      await scheduler.activity({ kind: 'changed', projectId });
      await vi.advanceTimersByTimeAsync(85_000);
      await scheduler.activity({ kind: 'changed', projectId });
      await vi.advanceTimersByTimeAsync(89_999);
      expect(background).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(background).toHaveBeenCalledTimes(3);
      expect(scheduler.status(projectId)).toEqual({ busy: false, failed: false, current: true });
    } finally {
      await scheduler.close();
      vi.useRealTimers();
    }
  });

  it('resumes when execution conditions change and allows manual retry', async () => {
    vi.useFakeTimers();
    const background = vi.fn<() => Promise<KnowledgeMapUpdateResult>>().mockResolvedValue(failure);
    const manual = vi.fn<() => Promise<KnowledgeMapUpdateResult>>().mockResolvedValue(current);
    const scheduler = createKnowledgeScheduler({ main: true, now: Date.now, background, manual });
    try {
      scheduler.activate(projectId);
      await vi.advanceTimersByTimeAsync(30_001);
      expect(scheduler.status(projectId).failed).toBe(true);
      await scheduler.activity({ kind: 'execution-changed', projectId: null });
      await vi.advanceTimersByTimeAsync(30_001);
      expect(background).toHaveBeenCalledTimes(4);
      expect(await scheduler.update(projectId, new AbortController().signal, undefined)).toEqual(current);
      expect(manual).toHaveBeenCalledTimes(1);
      expect(scheduler.status(projectId).current).toBe(true);
    } finally {
      await scheduler.close();
      vi.useRealTimers();
    }
  });

  it('continues a partial run without declaring it current or retrying immediately', async () => {
    vi.useFakeTimers();
    const background = vi.fn<() => Promise<KnowledgeMapUpdateResult>>().mockResolvedValueOnce(partial).mockResolvedValue(current);
    const scheduler = createKnowledgeScheduler({ main: true, now: Date.now, background, manual: async () => current });
    try {
      scheduler.activate(projectId);
      await vi.advanceTimersByTimeAsync(1);
      expect(background).toHaveBeenCalledTimes(1);
      expect(scheduler.status(projectId)).toEqual({ busy: false, failed: false, current: false });
      await vi.advanceTimersByTimeAsync(14_998);
      expect(background).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(background).toHaveBeenCalledTimes(2);
      expect(scheduler.status(projectId).current).toBe(true);
    } finally {
      await scheduler.close();
      vi.useRealTimers();
    }
  });

  it('preempts the background request for chat and keeps pending work', async () => {
    vi.useFakeTimers();
    const background = vi.fn<(id: string, signal: AbortSignal) => Promise<KnowledgeMapUpdateResult>>()
      .mockImplementationOnce((_id, signal) => new Promise((resolve) => {
        signal.addEventListener('abort', () => resolve(failure), { once: true });
      })).mockResolvedValue(current);
    const scheduler = createKnowledgeScheduler({ main: true, now: Date.now, background, manual: async () => current });
    try {
      scheduler.activate(projectId);
      await vi.advanceTimersByTimeAsync(1);
      expect(scheduler.status(projectId).busy).toBe(true);
      await scheduler.activity({ kind: 'stream-start', projectId, streamId: 'stream' });
      await vi.advanceTimersByTimeAsync(100_000);
      expect(background).toHaveBeenCalledTimes(1);
      expect(background.mock.calls[0]?.[1].aborted).toBe(true);
      await scheduler.activity({ kind: 'stream-end', projectId, streamId: 'stream' });
      await vi.advanceTimersByTimeAsync(90_000);
      expect(background).toHaveBeenCalledTimes(2);
      expect(scheduler.status(projectId).current).toBe(true);
    } finally {
      await scheduler.close();
      vi.useRealTimers();
    }
  });
});
