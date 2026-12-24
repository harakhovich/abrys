import { useCallback, type InputHTMLAttributes, type Ref } from 'react';

export interface SwitchProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'role'> {
  ref?: Ref<HTMLInputElement>;
}

/**
 * An on/off switch built on a native checkbox. WebKit draws the platform
 * switch when it exposes the `switch` property; the component records that in
 * `data-native-switch` so the shared stylesheet can revert to the system
 * appearance. Other engines keep the styled checkbox fallback with switch
 * semantics and keyboard behavior. The caller supplies the clickable label.
 */
export function Switch({ className = '', ref, ...props }: SwitchProps) {
  const attach = useCallback((node: HTMLInputElement | null) => {
    if (node) node.dataset.nativeSwitch = String('switch' in node);
    if (typeof ref === 'function') return ref(node);
    if (ref) ref.current = node;
  }, [ref]);

  return (
    <input
      type="checkbox"
      role="switch"
      {...{ switch: '' }}
      className={['search-toggle', className].filter(Boolean).join(' ')}
      ref={attach}
      {...props}
    />
  );
}
