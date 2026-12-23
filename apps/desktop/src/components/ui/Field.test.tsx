import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Field } from './Field';

afterEach(cleanup);

describe('Field', () => {
  it('links a visible label and help text to a native input', () => {
    render(
      <Field label="Endpoint" help="Base URL of the provider">
        <input type="text" data-testid="ctrl" />
      </Field>,
    );
    const control = screen.getByTestId('ctrl');
    const label = screen.getByText('Endpoint');
    expect(label.tagName).toBe('LABEL');
    expect(control.tagName).toBe('INPUT');
    expect(label.getAttribute('for')).toBe(control.id);
    expect(control.id).toBeTruthy();
    const helpId = `${control.id}-help`;
    expect(control.getAttribute('aria-describedby')).toBe(helpId);
    expect(screen.getByText('Base URL of the provider').id).toBe(helpId);
    expect(control.getAttribute('aria-invalid')).toBeNull();
  });

  it('marks the control invalid and links the error message', () => {
    render(
      <Field label="Key" error="The key is required">
        <input type="password" data-testid="ctrl" />
      </Field>,
    );
    const control = screen.getByTestId('ctrl');
    expect(control.getAttribute('aria-invalid')).toBe('true');
    const error = screen.getByText('The key is required');
    expect(control.getAttribute('aria-describedby')).toBe(error.id);
  });

  it('keeps help and error together and lists both descriptions', () => {
    render(
      <Field label="Key" help="Stored in the keychain" error="The key is required">
        <input data-testid="ctrl" />
      </Field>,
    );
    const control = screen.getByTestId('ctrl');
    const describedBy = (control.getAttribute('aria-describedby') ?? '').split(' ');
    expect(describedBy).toContain(`${control.id}-error`);
    expect(describedBy).toContain(`${control.id}-help`);
    expect(screen.getByText('The key is required')).not.toBeNull();
    expect(screen.getByText('Stored in the keychain')).not.toBeNull();
  });

  it('does not wrap the control in a label', () => {
    render(
      <Field label="Name">
        <input data-testid="ctrl" />
      </Field>,
    );
    expect(screen.getByTestId('ctrl').closest('label')).toBeNull();
  });
});