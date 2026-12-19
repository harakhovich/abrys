export function UnreadDot({ count = 0, label, testId = 'unread-dot' }: {
  count?: number;
  label: string;
  testId?: string;
}) {
  if (count <= 0) return null;
  return <span className="unread-dot" data-testid={testId} role="img" aria-label={label} />;
}
