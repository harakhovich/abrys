import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Switch } from './Switch';

afterEach(cleanup);

describe('Switch', () => {
  it('renders a native checkbox with switch semantics and records native support', () => {
    render(<Switch aria-label="Use in answers" />);
    const control = screen.getByRole('switch', { name: 'Use in answers' }) as HTMLInputElement;
    expect(control.tagName).toBe('INPUT');
    expect(control.type).toBe('checkbox');
    expect(control.getAttribute('switch')).toBe('');
    // The capability detection runs so the stylesheet can pick the system
    // switch or the styled fallback. The value depends on the engine.
    expect(control.hasAttribute('data-native-switch')).toBe(true);
  });

  it('toggles and reports the new value', async () => {
    const seen: boolean[] = [];
    const user = userEvent.setup();
    render(<Switch aria-label="Accepts images" onChange={(event) => seen.push(event.currentTarget.checked)} />);
    const control = screen.getByRole('switch', { name: 'Accepts images' }) as HTMLInputElement;
    expect(control.checked).toBe(false);
    await user.click(control);
    expect(seen).toEqual([true]);
    expect(control.checked).toBe(true);
  });

  it('stays unchanged and silent when disabled', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<Switch aria-label="Locked" disabled onChange={onChange} />);
    const control = screen.getByRole('switch', { name: 'Locked' }) as HTMLInputElement;
    expect(control.disabled).toBe(true);
    await user.click(control);
    expect(onChange).not.toHaveBeenCalled();
    expect(control.checked).toBe(false);
  });

  it('keeps the shared switch class and merges extra classes', () => {
    render(<Switch aria-label="Use in answers" className="extra" />);
    const className = screen.getByRole('switch', { name: 'Use in answers' }).className;
    expect(className).toContain('search-toggle');
    expect(className).toContain('extra');
  });
});
