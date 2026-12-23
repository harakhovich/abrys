import { cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from 'react';

export interface FieldProps {
  /** Visible label shown above the control. */
  label: string;
  /** Help text shown below the control. */
  help?: string;
  /** Validation message shown below the control. The caller supplies it. */
  error?: string | null;
  className?: string;
  /** A single native input. Field links the label and the feedback to it. */
  children: ReactNode;
}

/**
 * Groups one control with a visible label above it and help or an error below
 * it. Field generates the control id, points the label and the feedback at the
 * control, and marks the control invalid when an error is present. The caller
 * supplies the control, the help text, and the validation result.
 */
export function Field({ label, help, error, className = '', children }: FieldProps) {
  const id = useId();
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy = [error ? errorId : null, help ? helpId : null].filter(Boolean).join(' ') || undefined;
  const control = isValidElement(children)
    ? cloneElement(children as ReactElement<Record<string, unknown>>, {
        id,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : undefined,
      })
    : children;
  return (
    <div className={['ui-field', className].filter(Boolean).join(' ')}>
      <label htmlFor={id}>{label}</label>
      {control}
      {error ? <p className="ui-field-error" id={errorId}>{error}</p> : null}
      {help ? <p className="ui-field-help" id={helpId}>{help}</p> : null}
    </div>
  );
}