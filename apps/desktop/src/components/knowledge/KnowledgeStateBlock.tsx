import type { ReactNode } from 'react';
import { AppIcon } from '../AppIcon';
import type { IconName } from '../../platform/icons';
import { Button } from '../ui/button';
import './knowledgeState.css';

type Action = Readonly<{ label: string; run: () => void; disabled?: boolean; testId?: string }>;

export function KnowledgeStateBlock({ icon, title, explanation, status, primary, secondary, slim, detail, error }: Readonly<{
  icon?: IconName;
  title: string;
  explanation?: ReactNode;
  status?: ReactNode;
  primary?: Action;
  secondary?: Action;
  slim?: boolean;
  detail?: Readonly<{ label: string; text: string }>;
  error?: boolean;
}>) {
  return <section className={slim ? 'knowledge-state-banner' : 'knowledge-state-block'} data-testid="knowledge-state">
    {icon && <AppIcon name={icon} size={24} />}
    <div className="knowledge-state-text">
      <h2 role={error ? 'alert' : undefined}>{title}</h2>
      {explanation && <p>{explanation}</p>}
      {status && <p role="status">{status}</p>}
      {detail && <details><summary>{detail.label}</summary><p>{detail.text}</p></details>}
    </div>
    {(primary || secondary) && <div className="knowledge-state-actions">
      {primary && <Button data-testid={primary.testId} disabled={primary.disabled} onClick={primary.run}>{primary.label}</Button>}
      {secondary && <Button data-testid={secondary.testId} variant="secondary" disabled={secondary.disabled} onClick={secondary.run}>{secondary.label}</Button>}
    </div>}
  </section>;
}
