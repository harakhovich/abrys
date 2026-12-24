import { cloneElement, useId, type AriaAttributes, type ReactElement } from 'react';

type ControlProps = Pick<AriaAttributes, 'aria-describedby' | 'aria-invalid'> & { id?: string };

export interface FieldProps {
  /** Visible label shown above the control. */
  label: string;
  /** Help text shown below the control. */
  help?: string;
  /** Validation message shown below the control. The caller supplies it. */
  error?: string | null;
  className?: string;
  /** A single native input. Field links the label and the feedback to it. */
  children: ReactElement<ControlProps>;
}

/**
 * Groups one control with a visible label above it and help or an error below
 * it. Field supplies a control id if needed, points the label and feedback at the
 * control, and marks the control invalid when an error is present. The caller
 * supplies the control, the help text, and the validation result.
 */
export function Field({ label, help, error, className = '', children }: FieldProps) {
  const generatedId = useId();
  const id = children.props.id ?? generatedId;
  const helpId = `${generatedId}-help`;
  const errorId = `${generatedId}-error`;
  const describedBy = [error ? errorId : null, help ? helpId : null, children.props['aria-describedby']].filter(Boolean).join(' ') || undefined;
  const control = cloneElement(children, {
    id,
    'aria-describedby': describedBy,
    'aria-invalid': error ? true : children.props['aria-invalid'],
  });
  return (
    <div className={['ui-field', className].filter(Boolean).join(' ')}>
      <label htmlFor={id}>{label}</label>
      {control}
      {error ? <p className="ui-field-error" id={errorId}>{error}</p> : null}
      {help ? <p className="ui-field-help" id={helpId}>{help}</p> : null}
    </div>
  );
}
