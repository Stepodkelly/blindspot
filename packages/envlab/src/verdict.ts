/**
 * Verdict computation — the honesty core of Blindspot.
 *
 * Honesty rules (from contract, asserted by adversary tests):
 *  1. Never report reproduction without at least one outcome === 'fail'.
 *  2. Never emit a claim of safety. 'not_proven' is the strongest negative.
 *  3. untestedAxes is derived from registry.filter(a => !a.exercised).
 *  4. outcome === 'error' is not evidence of a bug.
 *  5. Never return 'not_proven' when a failure was observed.
 *  6. NO VACUOUS CLAIMS. Positive verdicts require non-empty completed runs.
 *     `[].every(...)` is true — guard every universal check with length > 0.
 *
 * Decision procedure over completed runs only (never error):
 *  - Nothing completed → not_proven
 *  - No failures anywhere → not_proven
 *  - Any axis whose completed runs disagree → env_attributed
 *  - Everything that completed failed (non-empty) → likely_real
 *
 * Attribution is direction-agnostic: baseline↔variant flip either way
 * implicates the axis. No baseline anchor is required — two completed
 * runs of the same axis that differ are enough.
 */

import type { Axis, RunResult, Verdict, VerdictKind } from '@blindspot/contract';
import { toUntestedAxes } from './axes.js';

function assertNoSafe(statement: string): string {
  if (/\bsafe\b/i.test(statement)) {
    throw new Error(`Verdict statement must never contain "safe": ${statement}`);
  }
  return statement;
}

function isCompleted(r: RunResult): boolean {
  return r.outcome === 'pass' || r.outcome === 'fail';
}

/**
 * Axes whose completed runs are not unanimous (both pass and fail present).
 * An axis with zero completed runs cannot disagree — empty is not disagreement.
 */
function disagreeingAxes(completed: RunResult[]): string[] {
  const byAxis = new Map<string, { pass: boolean; fail: boolean; n: number }>();
  for (const r of completed) {
    let entry = byAxis.get(r.axisId);
    if (!entry) {
      entry = { pass: false, fail: false, n: 0 };
      byAxis.set(r.axisId, entry);
    }
    entry.n += 1;
    if (r.outcome === 'pass') entry.pass = true;
    if (r.outcome === 'fail') entry.fail = true;
  }
  return [...byAxis.entries()]
    .filter(([, v]) => v.n > 0 && v.pass && v.fail)
    .map(([id]) => id)
    .sort();
}

/**
 * Direction-aware clause for one attributed axis.
 * Names failing configs first, then the working (passing) ones.
 */
function axisDirectionClause(axisId: string, completed: RunResult[]): string {
  const forAxis = completed.filter((r) => r.axisId === axisId);
  const failing = [
    ...new Set(forAxis.filter((r) => r.outcome === 'fail').map((r) => r.variantId)),
  ].sort();
  const passing = [
    ...new Set(forAxis.filter((r) => r.outcome === 'pass').map((r) => r.variantId)),
  ].sort();
  const failPart = failing.map((id) => `${axisId}=${id}`).join(', ');
  const passPart = passing.map((id) => `${axisId}=${id}`).join(', ');
  return `fails under ${failPart}, passes under ${passPart}`;
}

function simulatedNote(attributedAxes: string[], registry: Axis[]): string {
  const sim = attributedAxes.filter(
    (id) => registry.find((a) => a.id === id)?.fidelity === 'simulated',
  );
  if (sim.length === 0) return '';
  return ` Simulated evidence only for: ${sim.join(', ')}.`;
}

function nothingExecutedStatement(
  results: RunResult[],
  untestedIds: string[],
): string {
  if (results.length === 0) {
    if (untestedIds.length > 0) {
      return (
        `Not proven: no environment was exercised for this repro; ` +
        `declared but unavailable axes: ${untestedIds.join(', ')}.`
      );
    }
    return 'Not proven: no environment was exercised for this repro; nothing was executed.';
  }
  return (
    'Not proven: no run completed (all were harness errors); ' +
    'nothing was executed that could evidence a bug.'
  );
}

/**
 * Pure. No I/O, no clock, no model calls.
 */
export function computeVerdict(results: RunResult[], registry: Axis[]): Verdict {
  const untestedAxes = toUntestedAxes(registry);
  const evidence = [...results];

  const completed = results.filter(isCompleted);
  const fails = completed.filter((r) => r.outcome === 'fail');
  const passes = completed.filter((r) => r.outcome === 'pass');

  let kind: VerdictKind;
  let attributedAxes: string[] = [];
  let statement: string;

  // Rule 6: zero completed runs is the absence of evidence — never a positive claim.
  if (completed.length === 0) {
    kind = 'not_proven';
    statement = nothingExecutedStatement(
      results,
      untestedAxes.map((a) => a.id),
    );
  } else if (fails.length === 0) {
    // Completed runs exist, but none failed.
    kind = 'not_proven';
    statement =
      'Not proven: every exercised environment passed; absence of failure is not evidence of correctness.';
  } else {
    // Rule 5: a failure was observed — never not_proven from here.
    // Rule 1 is also satisfied (fails.length > 0).
    const disagreed = disagreeingAxes(completed);
    if (disagreed.length > 0) {
      kind = 'env_attributed';
      attributedAxes = disagreed; // already sorted + unique; non-empty by construction
      const clauses = attributedAxes.map((id) => axisDirectionClause(id, completed));
      statement = assertNoSafe(
        `Environment-attributed: ${clauses.join('; ')}.` +
          simulatedNote(attributedAxes, registry),
      );
    } else if (completed.length > 0 && passes.length === 0) {
      // Every completed run failed — length guard defeats [].every vacuously.
      kind = 'likely_real';
      statement = assertNoSafe(
        'Likely real: every completed run failed; environment does not explain the failure.',
      );
    } else {
      // Failures observed, some passes, but no within-axis disagreement
      // (e.g. different axes unanimously diverge). Still a positive claim.
      kind = 'likely_real';
      statement = assertNoSafe(
        'Likely real: failures observed with no within-axis disagreement; environment does not localize the cause.',
      );
    }
  }

  statement = assertNoSafe(statement);

  return {
    kind,
    attributedAxes,
    statement,
    untestedAxes,
    evidence,
  };
}
