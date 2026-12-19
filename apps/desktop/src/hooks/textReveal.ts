// Decouple presentation from irregular provider chunks. Never catch up in one
// large jump: each tick reveals at most three Unicode code points (~94/s).
export function textReveal(append: (text: string) => void, signal: AbortSignal) {
  let pending: string[] = [];
  let offset = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resolve: (() => void) | undefined;
  let ending = false;

  const complete = () => {
    signal.removeEventListener('abort', flush);
    resolve?.();
  };
  const tick = () => {
    timer = undefined;
    append(pending.slice(offset, offset + 3).join(''));
    offset += 3;
    if (offset < pending.length) timer = setTimeout(tick, 32);
    else {
      pending = [];
      offset = 0;
      if (ending) complete();
    }
  };
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (offset < pending.length) append(pending.slice(offset).join(''));
    pending = [];
    offset = 0;
    if (ending) complete();
  }
  signal.addEventListener('abort', flush, { once: true });
  return {
    push(text: string) {
      if (!text) return;
      if (signal.aborted) { append(text); return; }
      pending = pending.concat(Array.from(text));
      timer ??= setTimeout(tick, 32);
    },
    finish(immediate = false): Promise<void> {
      ending = true;
      const done = new Promise<void>((accept) => { resolve = accept; });
      if (immediate || signal.aborted) flush();
      if (!timer) complete();
      return done;
    },
  };
}
