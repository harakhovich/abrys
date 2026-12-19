import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Button } from './button';

describe('Button', () => {
  it('renders a token button', () => {
    render(<Button variant="secondary">Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' }).className).toContain('secondary');
  });
});
