import type { Axis, Fidelity, RunResult } from '@blindspot/contract';

/**
 * Prefer RunResult.fidelity; fall back to Axis.fidelity only when the run omits it.
 * Never infer from axis id or backend presence.
 */
export function resolveRunFidelity(
  result: RunResult,
  axis: Axis | undefined,
): Fidelity | null {
  if (result.fidelity === 'native' || result.fidelity === 'simulated') {
    return result.fidelity;
  }
  if (axis) return axis.fidelity;
  return null;
}

/** Completed program outcomes — not harness errors. */
export function isProgramEvidence(result: RunResult): boolean {
  return result.outcome === 'pass' || result.outcome === 'fail';
}

export interface AxisFidelitySummary {
  axisId: string;
  label: string;
  /** Distinct fidelities observed on program evidence for this axis. */
  fidelities: Fidelity[];
}

/**
 * Fidelity summary for axes that are part of the finding (attributed, or
 * carrying a program failure). Error-only rows are excluded from evidence
 * language but still labelled in the matrix.
 */
export function summarizeCitedFidelity(
  evidence: RunResult[],
  axes: Axis[],
  attributedAxes: string[],
): AxisFidelitySummary[] {
  const byAxis = new Map<string, Set<Fidelity>>();

  for (const result of evidence) {
    if (!isProgramEvidence(result)) continue;
    const axis = axes.find((a) => a.id === result.axisId);
    const cited =
      attributedAxes.includes(result.axisId) || result.outcome === 'fail';
    if (!cited) continue;
    const fidelity = resolveRunFidelity(result, axis);
    if (!fidelity) continue;
    let set = byAxis.get(result.axisId);
    if (!set) {
      set = new Set();
      byAxis.set(result.axisId, set);
    }
    set.add(fidelity);
  }

  return [...byAxis.entries()].map(([axisId, set]) => {
    const axis = axes.find((a) => a.id === axisId);
    const fidelities: Fidelity[] = [];
    if (set.has('native')) fidelities.push('native');
    if (set.has('simulated')) fidelities.push('simulated');
    return {
      axisId,
      label: axis?.label ?? axisId,
      fidelities,
    };
  });
}
