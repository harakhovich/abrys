import { afterEach, expect, it, vi } from 'vitest';
import { textReveal } from './textReveal';

afterEach(() => vi.useRealTimers());

it('paces a complete provider burst, preserves Unicode, and drains before finishing', async () => {
  vi.useFakeTimers();
  let text = '';
  const reveal = textReveal((chunk) => { text += chunk; }, new AbortController().signal);
  reveal.push('Привет 🌍!');
  const done = vi.fn();
  const finished = reveal.finish().then(done);
  expect(text).toBe('');
  await vi.advanceTimersByTimeAsync(32);
  expect(text).toBe('При');
  expect(done).not.toHaveBeenCalled();
  await vi.runAllTimersAsync();
  await finished;
  expect(text).toBe('Привет 🌍!');
  expect(done).toHaveBeenCalledOnce();
});

it('stopping drains only received text and cancels delayed updates', async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const append = vi.fn();
  const reveal = textReveal(append, controller.signal);
  reveal.push('partial response');
  const done = reveal.finish();
  controller.abort();
  await done;
  expect(append).toHaveBeenCalledExactlyOnceWith('partial response');
  await vi.runAllTimersAsync();
  expect(append).toHaveBeenCalledOnce();
});

it('continues pacing when new chunks arrive after a gap', async () => {
  vi.useFakeTimers();
  let text = '';
  const reveal = textReveal((chunk) => { text += chunk; }, new AbortController().signal);
  reveal.push('abc');
  await vi.advanceTimersByTimeAsync(200);
  reveal.push('defgh');
  expect(text).toBe('abc');
  const done = reveal.finish();
  await vi.advanceTimersByTimeAsync(32);
  expect(text).toBe('abcdef');
  await vi.runAllTimersAsync();
  await done;
  expect(text).toBe('abcdefgh');
});
