import type { ReactNode } from 'react';

interface DisclosureProps {
  summary: string;
  children: ReactNode;
  className?: string;
  defaultOpen?: boolean;
}

/** Moth-style disclosure: + / − via summary::after. */
export function Disclosure({
  summary,
  children,
  className,
  defaultOpen = false,
}: DisclosureProps) {
  return (
    <details
      className={className ? `disclosure ${className}` : 'disclosure'}
      {...(defaultOpen ? { open: true } : {})}
    >
      <summary className="disclosure__summary">{summary}</summary>
      <div className="disclosure__body">{children}</div>
    </details>
  );
}
