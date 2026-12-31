import type { KnowledgeActivity, KnowledgeMapUpdateInput, KnowledgeMapUpdateResult } from '@abrys/core';

const quietMs = 90_000;
const maxWaitMs = 600_000;
const retryMs = 30_000;

type Pending = Readonly<{ firstAt: number; dueAt: number; failures: number; generation: number }>;

export function scheduleKnowledgeChange(previous: Pending | undefined, now: number, immediate: boolean): Pending {
  const firstAt = previous?.firstAt ?? now;
  const failures = previous?.failures ?? 0;
  return {
    firstAt, failures,
    generation: (previous?.generation ?? 0) + 1,
    dueAt: failures >= 2 ? Infinity : failures === 1 ? previous?.dueAt ?? now + retryMs
      : immediate ? now : Math.min(now + quietMs, firstAt + maxWaitMs),
  };
}

type Options = Readonly<{
  main: boolean;
  now: () => number;
  background: (projectId: string, signal: AbortSignal) => Promise<KnowledgeMapUpdateResult | null>;
  manual: (projectId: string, signal: AbortSignal, progress: KnowledgeMapUpdateInput['onProgress']) => Promise<KnowledgeMapUpdateResult>;
}>;

type Signal = KnowledgeActivity | Readonly<{ kind: 'activate' | 'display' | 'left-chat'; projectId: string }>;
const channelName = 'abrys.knowledge.activity';

export function createKnowledgeScheduler(options: Options) {
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(channelName);
  const projects = new Set<string>();
  const pending = new Map<string, Pending>();
  const streams = new Map<string, ReturnType<typeof setTimeout>>();
  const heartbeats = new Map<string, ReturnType<typeof setInterval>>();
  const currentProjects = new Set<string>();
  const listeners = new Map<string, Set<(revoked: boolean) => void>>();
  const idleWaiters = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: { projectId: string; abort: AbortController; done: Promise<void> } | null = null;
  let manualCount = 0;
  let closed = false;

  function notify(projectId: string, revoked = false) {
    for (const listener of listeners.get(projectId) ?? []) listener(revoked);
  }

  function arm() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (closed || !options.main || streams.size || running || manualCount) return;
    let next: { projectId: string; entry: Pending } | null = null;
    for (const [projectId, entry] of pending) {
      if (Number.isFinite(entry.dueAt) && (!next || entry.dueAt < next.entry.dueAt)) next = { projectId, entry };
    }
    if (!next) return;
    const { projectId, entry } = next;
    timer = setTimeout(() => {
      timer = null;
      const abort = new AbortController();
      const done = run(projectId, entry, abort);
      running = { projectId, abort, done };
      sendDisplay(projectId);
    }, Math.max(0, entry.dueAt - options.now()));
  }

  function finish(projectId: string, before: Pending, outcome: KnowledgeMapUpdateResult | null, aborted: boolean) {
    const current = pending.get(projectId);
    if (!current) return;
    if (aborted) {
      pending.set(projectId, scheduleKnowledgeChange(current, options.now(), false));
    } else if (outcome?.status === 'error') {
      const failures = outcome.error.retryable ? before.failures + 1 : 2;
      pending.set(projectId, { ...current, failures, dueAt: failures >= 2 ? Infinity : options.now() + retryMs });
    } else if (current.generation === before.generation) {
      pending.delete(projectId);
    } else {
      pending.set(projectId, { ...current, failures: 0 });
    }
  }

  async function run(projectId: string, before: Pending, abort: AbortController) {
    let outcome: KnowledgeMapUpdateResult | null = null;
    try {
      outcome = await options.background(projectId, abort.signal);
    } catch {
      outcome = { status: 'error', error: { code: 'unavailable', message: 'Map update failed.', retryable: true } };
    } finally {
      finish(projectId, before, outcome, abort.signal.aborted);
      if (outcome && outcome.status !== 'error' && !pending.has(projectId)) currentProjects.add(projectId);
      running = null;
      sendDisplay(projectId);
      arm();
    }
  }

  function apply(event: Signal) {
    if (event.kind === 'display') {
      notify(event.projectId);
      return;
    }
    if (event.kind === 'stream-start') {
      const old = streams.get(event.streamId);
      if (old !== undefined) clearTimeout(old);
      streams.set(event.streamId, setTimeout(() => {
        streams.delete(event.streamId);
        if (!streams.size) for (const done of idleWaiters) done();
        arm();
      }, 120_000));
      running?.abort.abort();
    }
    if (event.kind === 'stream-end') {
      const old = streams.get(event.streamId);
      if (old !== undefined) clearTimeout(old);
      streams.delete(event.streamId);
      if (!streams.size) for (const done of idleWaiters) done();
    }
    const projectId = event.projectId;
    if (projectId) {
      if (event.kind === 'left-chat') {
        const queued = pending.get(projectId);
        if (queued) pending.set(projectId, scheduleKnowledgeChange(queued, options.now(), true));
        arm();
        return;
      }
      if (event.kind === 'activate') projects.add(projectId);
      if (event.kind !== 'activate') currentProjects.delete(projectId);
      if (event.kind === 'revoked' && running?.projectId === projectId) running.abort.abort();
      if (projects.has(projectId) && event.kind !== 'stream-start') {
        pending.set(projectId, scheduleKnowledgeChange(pending.get(projectId), options.now(), event.kind === 'activate' || event.kind === 'revoked'));
      }
      notify(projectId, event.kind === 'revoked');
    }
    arm();
  }

  function signal(event: Signal) {
    if (closed) return;
    apply(event);
    channel?.postMessage(event);
  }

  function sendDisplay(projectId: string) {
    signal({ kind: 'display', projectId });
  }

  if (channel) {
    channel.onmessage = ({ data }: MessageEvent<Signal>) => {
      if (!data || typeof data !== 'object') return;
      if (data.kind === 'stream-start' || data.kind === 'stream-end') {
        if (typeof data.streamId === 'string') apply(data);
      } else if (['display', 'activate', 'changed', 'revoked', 'left-chat'].includes(data.kind) && typeof data.projectId === 'string') {
        apply(data);
      }
    };
  }

  async function foreground<T>(operation: () => Promise<T>, signal: AbortSignal): Promise<T> {
    manualCount += 1;
    arm();
    const previous = running;
    previous?.abort.abort();
    try {
      await previous?.done;
      signal.throwIfAborted();
      while (streams.size) {
        await new Promise<void>((resolve, reject) => {
          const finish = () => {
            idleWaiters.delete(finish);
            signal.removeEventListener('abort', stop);
            resolve();
          };
          const stop = () => {
            idleWaiters.delete(finish);
            reject(signal.reason);
          };
          idleWaiters.add(finish);
          signal.addEventListener('abort', stop, { once: true });
        });
        signal.throwIfAborted();
      }
      if (closed) throw new DOMException('Aborted', 'AbortError');
      return await operation();
    } finally {
      manualCount -= 1;
      arm();
    }
  }

  return {
    async close() {
      closed = true;
      const current = running;
      current?.abort.abort();
      pending.clear();
      projects.clear();
      if (timer !== null) clearTimeout(timer);
      for (const timeout of streams.values()) clearTimeout(timeout);
      for (const pulse of heartbeats.values()) clearInterval(pulse);
      streams.clear();
      heartbeats.clear();
      channel?.close();
      for (const done of idleWaiters) done();
      await current?.done;
      listeners.clear();
    },
    foreground,
    leaveChat(projectId: string) { signal({ kind: 'left-chat', projectId }); },
    activate(projectId: string) { signal({ kind: 'activate', projectId }); },
    recover(ids: readonly string[]) {
      for (const projectId of ids) apply({ kind: 'activate', projectId });
    },
    async activity(event: KnowledgeActivity) {
      const previous = running;
      signal(event);
      if (event.kind === 'stream-start') {
        heartbeats.set(event.streamId, setInterval(() => signal(event), 30_000));
      } else if (event.kind === 'stream-end') {
        const pulse = heartbeats.get(event.streamId);
        if (pulse !== undefined) clearInterval(pulse);
        heartbeats.delete(event.streamId);
      }
      if ((event.kind === 'revoked' || event.kind === 'stream-start') && previous?.abort.signal.aborted) {
        await previous.done;
      }
    },
    status(projectId: string) {
      return { busy: running?.projectId === projectId, current: currentProjects.has(projectId), failed: (pending.get(projectId)?.failures ?? 0) >= 2 };
    },
    subscribe(projectId: string, listener: (revoked: boolean) => void) {
      const group = listeners.get(projectId) ?? new Set();
      group.add(listener);
      listeners.set(projectId, group);
      return () => {
        group.delete(listener);
        if (!group.size) listeners.delete(projectId);
      };
    },
    update(projectId: string, abort: AbortSignal, progress: KnowledgeMapUpdateInput['onProgress']) {
      return foreground(async () => {
        abort.throwIfAborted();
        const generation = pending.get(projectId)?.generation;
        try {
          const outcome = await options.manual(projectId, abort, progress);
          if (outcome.status !== 'error' && pending.get(projectId)?.generation === generation) {
            pending.delete(projectId);
            currentProjects.add(projectId);
          }
          return outcome;
        } finally {
          sendDisplay(projectId);
        }
      }, abort);
    },
  };
}

export type KnowledgeScheduler = ReturnType<typeof createKnowledgeScheduler>;
