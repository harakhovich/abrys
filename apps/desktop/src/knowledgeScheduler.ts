import { ModelUnavailableError, type KnowledgeActivity, type KnowledgeErrorCode, type KnowledgeMapUpdateInput, type KnowledgeMapUpdateResult, type KnowledgeNotesProgress, type KnowledgeNotesRefreshResult } from '@abrys/core';

const quietMs = 90_000;
const maxWaitMs = 600_000;
const retryMs = 30_000;
const continuationMs = 15_000;
const maxFailures = 2;

export type KnowledgeGenerationKind = 'map' | 'notes';
type GenerationResult = KnowledgeMapUpdateResult | KnowledgeNotesRefreshResult;
type NotesPreview = NonNullable<Extract<KnowledgeNotesProgress, { stage: 'writing' }>['completed']>;
type GenerationStatus =
  | Readonly<{ kind: 'running'; batches: number; notes?: KnowledgeNotesProgress; preview?: readonly NotesPreview[] }>
  | Readonly<{ kind: 'finished'; result: Exclude<GenerationResult['status'], 'error'> }>
  | Readonly<{ kind: 'error'; code: KnowledgeErrorCode | 'unexpected'; detail?: string }>;
type GenerationEntry = Readonly<{
  status: GenerationStatus;
  active?: Readonly<{ controller: AbortController; done: Promise<void> }>;
}>;

type Pending = Readonly<{
  firstAt: number; dueAt: number | null; failures: number; generation: number; errorCode?: KnowledgeErrorCode;
}>;

export function scheduleKnowledgeChange(previous: Pending | undefined, now: number, immediate: boolean): Pending {
  const active = previous?.dueAt === null ? undefined : previous;
  const firstAt = active?.firstAt ?? now;
  const failures = active?.failures ?? 0;
  return {
    firstAt, failures,
    generation: (previous?.generation ?? 0) + 1,
    dueAt: failures ? active?.dueAt ?? now + retryMs
      : immediate ? now : Math.min(now + quietMs, firstAt + maxWaitMs),
  };
}

type Options = Readonly<{
  main: boolean;
  now: () => number;
  background: (projectId: string, signal: AbortSignal) => Promise<KnowledgeMapUpdateResult | null>;
  manual: (projectId: string, signal: AbortSignal, progress: KnowledgeMapUpdateInput['onProgress'], retryEmpty?: boolean) => Promise<KnowledgeMapUpdateResult>;
}>;

type Signal = KnowledgeActivity | Readonly<{ kind: 'activate' | 'display' | 'left-chat'; projectId: string }>;
type Scheduled = Readonly<{ projectId: string; entry: Pending; dueAt: number }>;
const channelName = 'abrys.knowledge.activity';

export function createKnowledgeScheduler(options: Options) {
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(channelName);
  const projects = new Set<string>();
  const pending = new Map<string, Pending>();
  const streams = new Map<string, ReturnType<typeof setTimeout>>();
  const heartbeats = new Map<string, ReturnType<typeof setInterval>>();
  const currentProjects = new Set<string>();
  const listeners = new Map<string, Set<(revoked: boolean, statusOnly: boolean) => void>>();
  const idleWaiters = new Set<() => void>();
  const foregroundMaps = new Map<AbortController, string>();
  const generations = {
    map: new Map<string, GenerationEntry>(),
    notes: new Map<string, GenerationEntry>(),
  };
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: { projectId: string; abort: AbortController; done: Promise<void> } | null = null;
  let manualCount = 0;
  let closed = false;

  function notify(projectId: string, revoked = false, statusOnly = false) {
    for (const listener of listeners.get(projectId) ?? []) listener(revoked, statusOnly);
  }

  function arm() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (closed || !options.main || streams.size || running || manualCount) return;
    let next: Scheduled | null = null;
    for (const [projectId, entry] of pending) {
      const { dueAt } = entry;
      if (dueAt !== null && (!next || dueAt < next.dueAt)) next = { projectId, entry, dueAt };
    }
    if (!next) return;
    const { projectId, entry, dueAt } = next;
    timer = setTimeout(() => {
      timer = null;
      const abort = new AbortController();
      const done = Promise.resolve().then(() => run(projectId, entry, abort));
      running = { projectId, abort, done };
      sendDisplay(projectId);
    }, Math.max(0, dueAt - options.now()));
  }

  function finish(projectId: string, before: Pending, outcome: KnowledgeMapUpdateResult | null, aborted: boolean) {
    const current = pending.get(projectId);
    if (!current) return;
    const now = options.now();
    const newerWork = current.generation !== before.generation;
    if (outcome?.status === 'partial') {
      pending.set(projectId, {
        ...current, firstAt: now, failures: 0,
        dueAt: Math.max(now + continuationMs, newerWork ? current.dueAt ?? 0 : 0),
      });
    } else if (newerWork) {
      if (!aborted && outcome?.status === 'error') {
        pending.set(projectId, { ...current, dueAt: Math.max(now + retryMs, current.dueAt ?? 0) });
      }
    } else if (aborted) {
      pending.set(projectId, { ...current, dueAt: Math.max(now + continuationMs, current.dueAt ?? 0) });
    } else if (outcome?.status === 'error') {
      const failures = outcome.error.retryable ? before.failures + 1 : maxFailures;
      pending.set(projectId, {
        ...current, failures, errorCode: outcome.error.code, dueAt: failures >= maxFailures ? null : now + retryMs,
      });
    } else {
      pending.delete(projectId);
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
      if (!abort.signal.aborted && outcome && outcome.status !== 'error' && outcome.status !== 'partial' && !pending.has(projectId)) {
        currentProjects.add(projectId);
      }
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
    if (event.kind === 'execution-changed') {
      for (const [controller, projectId] of foregroundMaps) {
        if (event.projectId === null || event.projectId === projectId) controller.abort();
      }
      for (const projectId of event.projectId === null ? projects : [event.projectId]) {
        if (!projects.has(projectId)) continue;
        const queued = pending.get(projectId);
        if (running?.projectId === projectId) running.abort.abort();
        currentProjects.delete(projectId);
        pending.set(projectId, {
          ...scheduleKnowledgeChange(undefined, options.now(), true),
          generation: (queued?.generation ?? 0) + 1,
        });
        notify(projectId);
      }
      arm();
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
        if (queued && queued.dueAt !== null && !queued.failures && !running) {
          pending.set(projectId, { ...queued, dueAt: options.now() });
        }
        arm();
        return;
      }
      if (event.kind === 'activate') {
        if (projects.has(projectId)) return;
        projects.add(projectId);
      }
      if (event.kind !== 'activate') currentProjects.delete(projectId);
      if (event.kind === 'revoked') {
        if (running?.projectId === projectId) running.abort.abort();
        for (const jobs of Object.values(generations)) {
          const entry = jobs.get(projectId);
          if (!entry?.active) continue;
          entry.active.controller.abort();
          jobs.set(projectId, { active: entry.active, status: { kind: 'running', batches: 0 } });
        }
        for (const [controller, pendingProject] of foregroundMaps) {
          if (pendingProject === projectId) controller.abort();
        }
      }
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
      } else if (data.kind === 'execution-changed') {
        if (data.projectId === null || typeof data.projectId === 'string') apply(data);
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

  function generate(
    projectId: string,
    kind: KnowledgeGenerationKind,
    operation: (signal: AbortSignal, progress: KnowledgeMapUpdateInput['onProgress'],
      notesProgress: (progress: KnowledgeNotesProgress) => void) => Promise<GenerationResult>,
  ): Promise<void> {
    const jobs = generations[kind];
    const existing = jobs.get(projectId)?.active;
    if (existing) return existing.done;
    if (closed) return Promise.resolve();
    const controller = new AbortController();
    const done = Promise.resolve().then(async () => {
      let batches = 0;
      const preview: NotesPreview[] = [];
      try {
        controller.signal.throwIfAborted();
        const outcome = await operation(controller.signal, () => {
          if (controller.signal.aborted) return;
          batches += 1;
          jobs.set(projectId, { status: { kind: 'running', batches }, active });
          notify(projectId);
        }, (notes) => {
          if (controller.signal.aborted) return;
          if (notes.stage === 'writing' && notes.completed) preview.push(notes.completed);
          jobs.set(projectId, { status: { kind: 'running', batches, notes, preview: [...preview] }, active });
          notify(projectId, false, true);
        });
        const status: GenerationStatus = outcome.status === 'error'
          ? { kind: 'error', code: outcome.error.code, detail: outcome.error.message }
          : { kind: 'finished', result: outcome.status };
        jobs.set(projectId, { status });
      } catch (error) {
        const cancelled = controller.signal.aborted || (error instanceof Error && error.name === 'AbortError');
        const code = cancelled ? 'cancelled' : error instanceof ModelUnavailableError ? 'unavailable' : 'unexpected';
        const detail = code === 'unexpected' && error instanceof Error ? error.message.slice(0, 320) : undefined;
        jobs.set(projectId, { status: { kind: 'error', code, ...(detail ? { detail } : {}) } });
      } finally {
        sendDisplay(projectId);
      }
    });
    const active = { controller, done };
    jobs.set(projectId, { status: { kind: 'running', batches: 0 }, active });
    notify(projectId, false, true);
    return done;
  }

  return {
    async close() {
      closed = true;
      const current = running;
      current?.abort.abort();
      const activeGenerations = Object.values(generations).flatMap((jobs) =>
        [...jobs.values()].flatMap(({ active }) => active ? [active] : []));
      for (const { controller } of activeGenerations) controller.abort();
      for (const controller of foregroundMaps.keys()) controller.abort();
      pending.clear();
      projects.clear();
      if (timer !== null) clearTimeout(timer);
      for (const timeout of streams.values()) clearTimeout(timeout);
      for (const pulse of heartbeats.values()) clearInterval(pulse);
      streams.clear();
      heartbeats.clear();
      channel?.close();
      for (const done of idleWaiters) done();
      await Promise.all([current?.done, ...activeGenerations.map(({ done }) => done)]);
      for (const jobs of Object.values(generations)) jobs.clear();
      listeners.clear();
    },
    foreground,
    generate,
    generationStatus(projectId: string, kind: KnowledgeGenerationKind) {
      return generations[kind].get(projectId)?.status;
    },
    cancelGeneration(projectId: string, kind: KnowledgeGenerationKind) {
      generations[kind].get(projectId)?.active?.controller.abort();
    },
    cancelGenerations(kind: KnowledgeGenerationKind) {
      for (const { active } of generations[kind].values()) active?.controller.abort();
    },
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
      if ((event.kind === 'revoked' || event.kind === 'stream-start' || event.kind === 'execution-changed') && previous?.abort.signal.aborted) {
        await previous.done;
      }
    },
    status(projectId: string) {
      const entry = pending.get(projectId);
      return {
        busy: running?.projectId === projectId,
        current: currentProjects.has(projectId),
        failed: entry?.dueAt === null,
        ...(entry?.dueAt === null && entry.errorCode ? { errorCode: entry.errorCode } : {}),
      };
    },
    subscribe(projectId: string, listener: (revoked: boolean, statusOnly: boolean) => void) {
      const group = listeners.get(projectId) ?? new Set();
      group.add(listener);
      listeners.set(projectId, group);
      return () => {
        group.delete(listener);
        if (!group.size) listeners.delete(projectId);
      };
    },
    async update(projectId: string, abort: AbortSignal, progress: KnowledgeMapUpdateInput['onProgress'], retryEmpty?: boolean) {
      const execution = new AbortController();
      const signal = AbortSignal.any([abort, execution.signal]);
      foregroundMaps.set(execution, projectId);
      try {
        return await foreground(async () => {
          signal.throwIfAborted();
          const previous = pending.get(projectId);
          const outcome = await options.manual(projectId, signal, progress, retryEmpty);
          if (outcome.status === 'partial') {
            currentProjects.delete(projectId);
            if (projects.has(projectId)) {
              const queued = pending.get(projectId) ?? scheduleKnowledgeChange(undefined, options.now(), false);
              pending.set(projectId, queued);
              finish(projectId, previous ?? queued, outcome, false);
            }
          } else if (outcome.status !== 'error' && pending.get(projectId)?.generation === previous?.generation) {
            pending.delete(projectId);
            currentProjects.add(projectId);
          }
          return outcome;
        }, signal);
      } finally {
        foregroundMaps.delete(execution);
        sendDisplay(projectId);
      }
    },
  };
}

export type KnowledgeScheduler = ReturnType<typeof createKnowledgeScheduler>;
