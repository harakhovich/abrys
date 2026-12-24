import { cleanup, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Button } from './button';

afterEach(cleanup);

describe('Button', () => {
  it('renders a token button', () => {
    render(<Button variant="secondary">Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' }).className).toContain('secondary');
  });

  it('defaults to a button element with the primary class and type', () => {
    render(<Button>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('type')).toBe('button');
    expect(button.className).toContain('ui-button');
    expect(button.className).toContain('btn');
  });

  it('applies the ghost class for the ghost variant', () => {
    render(<Button variant="ghost">Cancel</Button>);
    expect(screen.getByRole('button', { name: 'Cancel' }).className).toContain('button-ghost');
  });

  it('forwards a ref and the disabled attribute', () => {
    const ref = createRef<HTMLButtonElement>();
    render(<Button ref={ref} disabled>Save</Button>);
    expect(ref.current).not.toBeNull();
    expect(ref.current?.disabled).toBe(true);
    expect(ref.current?.getAttribute('type')).toBe('button');
  });
});
