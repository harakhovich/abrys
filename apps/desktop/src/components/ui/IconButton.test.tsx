import { cleanup, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { IconButton } from './IconButton';

afterEach(cleanup);

describe('IconButton', () => {
  it('renders a button with an accessible name, tooltip, and icon without a wrapper', () => {
    render(<IconButton icon="trash" label="Delete" />);
    const button = screen.getByRole('button', { name: 'Delete' });
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('title')).toBe('Delete');
    expect(button.querySelector('.app-icon')).not.toBeNull();
  });

  it('uses a custom title when the caller supplies one', () => {
    render(<IconButton icon="edit" label="Edit" title="Edit message" />);
    expect(screen.getByRole('button', { name: 'Edit' }).getAttribute('title')).toBe('Edit message');
  });

  it('forwards a ref to the button element', () => {
    const ref = createRef<HTMLButtonElement>();
    render(<IconButton ref={ref} icon="copy" label="Copy" />);
    expect(ref.current).not.toBeNull();
    expect(ref.current?.tagName).toBe('BUTTON');
  });
});
