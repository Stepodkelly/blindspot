/**
 * Test factories for the correctness-adversary suites (A1).
 *
 * Owned by A1. Source is never modified from here — these suites only observe.
 * Types come from the built contract; behaviour comes from src/.
 */

import type { Axis, Fidelity, Outcome, ReproSpec, RunResult, Variant } from '@blindspot/contract';

const DEFAULT_EXIT: Record<Outcome, number | null> = {
  pass: 0,
  fail: 1,
  error: null,
};

export interface ResultOverrides {
  axisId?: string;
  variantId?: string;
  isBaseline?: boolean;
  outcome?: Outcome;
  exitCode?: number | null;
  signature?: string;
  stdout?: string;
  stderr?: string;
  durationMs?: number;
  startedAt?: string;
}

/** A RunResult with every field fixed, so tests stay deterministic. */
export function mkResult(
  axisId: string,
  variantId: string,
  outcome: Outcome,
  overrides: ResultOverrides = {},
): RunResult {
  return {
    axisId,
    variantId,
    isBaseline: false,
    outcome,
    exitCode: DEFAULT_EXIT[outcome],
    signature: `sig:${axisId}:${variantId}:${outcome}`,
    stdout: '',
    stderr: '',
    durationMs: 1,
    startedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

/** Shorthand for a baseline run. */
export function mkBaseline(
  axisId: string,
  variantId: string,
  outcome: Outcome,
  overrides: ResultOverrides = {},
): RunResult {
  return mkResult(axisId, variantId, outcome, { isBaseline: true, ...overrides });
}

export interface AxisOverrides {
  label?: string;
  description?: string;
  fidelity?: Fidelity;
  baseline?: Variant;
  variants?: Variant[];
  exercised?: boolean;
}

/** A well-formed single-dimension axis: baseline env X=0, variant env X=1. */
export function mkAxis(id: string, exercised: boolean, overrides: AxisOverrides = {}): Axis {
  return {
    id,
    label: `${id} label`,
    description: `${id} description`,
    fidelity: 'native',
    baseline: { id: `${id}-base`, label: `${id} base`, env: { BLINDSPOT_X: '0' } },
    variants: [{ id: `${id}-v1`, label: `${id} v1`, env: { BLINDSPOT_X: '1' } }],
    exercised,
    ...overrides,
  };
}

export function mkRepro(dir: string, timeoutMs = 10_000): ReproSpec {
  return {
    id: dir,
    label: dir,
    dir,
    expectedAxis: null,
    timeoutMs,
  };
}

/** Distinct (axisId, variantId) pairs among completed (pass|fail) runs of one axis. */
export function completedConfigsFor(axisId: string, results: RunResult[]): Set<string> {
  return new Set(
    results
      .filter((r) => r.axisId === axisId && (r.outcome === 'pass' || r.outcome === 'fail'))
      .map((r) => r.variantId),
  );
}
