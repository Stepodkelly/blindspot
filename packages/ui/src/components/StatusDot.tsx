import type { Fidelity, Outcome } from '@blindspot/contract';

/**
 * Moth status-dot kind.
 * Colour is reserved for states that need attention — never for pass.
 */
export type StatusDotKind = 'pass' | 'fail' | 'simulated' | 'error' | 'none';

/**
 * Dot encoding (verbatim from Moth / design notes):
 *   pass      -> muted fill + strong border (no chromatic colour)
 *   fail      -> --error  (genuine program failure, native fidelity)
 *   simulated -> --rust   (failed — or flagged — under an approximation)
 *   error     -> --rust + the word "error" (harness, not program failure)
 *   untested  -> no dot
 */
export function statusDotKind(
  outcome: Outcome,
  fidelity: Fidelity,
): StatusDotKind {
  if (outcome === 'error') return 'error';
  if (outcome === 'fail' && fidelity === 'simulated') return 'simulated';
  if (outcome === 'fail') return 'fail';
  if (outcome === 'pass') return 'pass';
  return 'none';
}

export function statusLabel(
  outcome: Outcome,
  fidelity: Fidelity,
): string {
  if (outcome === 'error') return 'error';
  if (outcome === 'fail' && fidelity === 'simulated') return 'fail · simulated';
  if (outcome === 'fail') return 'fail';
  if (fidelity === 'simulated') return 'pass · simulated';
  return 'pass';
}

interface StatusDotProps {
  kind: StatusDotKind;
}

export function StatusDot({ kind }: StatusDotProps) {
  if (kind === 'none') return null;
  return (
    <span
      className={`status-dot status-dot--${kind}`}
      aria-hidden="true"
    />
  );
}
