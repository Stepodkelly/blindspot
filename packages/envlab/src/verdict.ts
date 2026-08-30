/**
 * Verdict computation — the honesty core of Blindspot.
 *
 * Honesty rules (from contract):
 *  1. Never report reproduction without at least one outcome === 'fail'.
 *  2. Never emit a claim of safety. 'not_proven' is the strongest negative.
 *  3. untestedAxes reflects what actually completed — not merely the exercised flag.
 *  4. outcome === 'error' is not evidence of a bug.
 *  5. Never return 'not_proven' when a failure was observed.
 *  6. NO VACUOUS CLAIMS. Comparative claims need a real comparison.
 *  7. Neither likely_real nor env_attributed without ≥2 distinct completed variants.
 *
 * Decision procedure (completed = pass|fail only):
 *  - Nothing completed / no failures     → not_proven
 *  - Too few runs, one variant, or flaky → reproduced_unattributed
 *  - Distinct variants of one axis flip  → env_attributed
 *  - All completed failed, ≥2 variants   → likely_real
 */

import type {
  Axis,
  MatrixSkipContext,
  RunResult,
  UntestedAxis,
  Verdict,
  VerdictKind,
} from '@blindspot/contract';
import { reasonForAxis } from './axes.js';

function isCompleted(r: RunResult): boolean {
  return r.outcome === 'pass' || r.outcome === 'fail';
}

/**
 * Rule 2 guard: only the fixed prose must not claim safety.
 * Interpolated variant ids (e.g. sandbox=safe) must not trip the check.
 */
function assertNoSafeProse(fixedProse: string): void {
  if (/\bsafe\b/i.test(fixedProse)) {
    throw new Error(`Verdict statement must never contain "safe": ${fixedProse}`);
  }
}

/**
 * A configuration is (axisId, variantId). Variant ids are only unique within
 * an axis — keying on variantId alone under-counts cross-axis comparisons.
 */
function configKey(r: { axisId: string; variantId: string }): string {
  return `${r.axisId}\0${r.variantId}`;
}

function distinctConfigCount(runs: RunResult[]): number {
  return new Set(runs.map(configKey)).size;
}

/** Same (axisId, variantId) produced both pass and fail — nondeterministic. */
function flakyConfigs(completed: RunResult[]): Array<{ axisId: string; variantId: string }> {
  const map = new Map<string, { pass: boolean; fail: boolean; axisId: string; variantId: string }>();
  for (const r of completed) {
    const key = configKey(r);
    let entry = map.get(key);
    if (!entry) {
      entry = { pass: false, fail: false, axisId: r.axisId, variantId: r.variantId };
      map.set(key, entry);
    }
    if (r.outcome === 'pass') entry.pass = true;
    if (r.outcome === 'fail') entry.fail = true;
  }
  return [...map.values()]
    .filter((e) => e.pass && e.fail)
    .map((e) => ({ axisId: e.axisId, variantId: e.variantId }))
    .sort((a, b) =>
      a.axisId === b.axisId
        ? a.variantId.localeCompare(b.variantId)
        : a.axisId.localeCompare(b.axisId),
    );
}

function flakyDisclosure(flaky: Array<{ axisId: string; variantId: string }>): string {
  if (flaky.length === 0) return '';
  const configs = flaky.map((f) => `${f.axisId}=${f.variantId}`).join(', ');
  return ` Also nondeterministic: ${configs} both passed and failed.`;
}

function compareConfigs(
  a: { axisId: string; variantId: string },
  b: { axisId: string; variantId: string },
): number {
  return a.axisId === b.axisId
    ? a.variantId.localeCompare(b.variantId)
    : a.axisId.localeCompare(b.axisId);
}

/**
 * Axes with genuine cross-variant disagreement: at least one stable failing
 * variantId and a DIFFERENT stable passing variantId. Flaky configs (same
 * variantId both ways) do not count toward attribution.
 */
function disagreeingAxes(completed: RunResult[]): string[] {
  const byAxis = new Map<string, Map<string, { pass: boolean; fail: boolean }>>();
  for (const r of completed) {
    let variants = byAxis.get(r.axisId);
    if (!variants) {
      variants = new Map();
      byAxis.set(r.axisId, variants);
    }
    let entry = variants.get(r.variantId);
    if (!entry) {
      entry = { pass: false, fail: false };
      variants.set(r.variantId, entry);
    }
    if (r.outcome === 'pass') entry.pass = true;
    if (r.outcome === 'fail') entry.fail = true;
  }

  const attributed: string[] = [];
  for (const [axisId, variants] of byAxis) {
    const stable = [...variants.entries()].filter(([, o]) => !(o.pass && o.fail));
    const failing = stable.filter(([, o]) => o.fail).map(([id]) => id);
    const passing = stable.filter(([, o]) => o.pass).map(([id]) => id);
    if (failing.length === 0 || passing.length === 0) continue;
    const failSet = new Set(failing);
    const passSet = new Set(passing);
    const cross =
      [...failSet].some((id) => !passSet.has(id)) ||
      [...passSet].some((id) => !failSet.has(id));
    if (cross && failing.length + passing.length >= 2) {
      attributed.push(axisId);
    }
  }
  return attributed.sort();
}

function axisDirectionClause(axisId: string, completed: RunResult[]): string {
  const forAxis = completed.filter((r) => r.axisId === axisId);
  const byVariant = new Map<string, { pass: boolean; fail: boolean }>();
  for (const r of forAxis) {
    let e = byVariant.get(r.variantId);
    if (!e) {
      e = { pass: false, fail: false };
      byVariant.set(r.variantId, e);
    }
    if (r.outcome === 'pass') e.pass = true;
    if (r.outcome === 'fail') e.fail = true;
  }
  const failing = [...byVariant.entries()]
    .filter(([, o]) => o.fail && !o.pass)
    .map(([id]) => id)
    .sort();
  const passing = [...byVariant.entries()]
    .filter(([, o]) => o.pass && !o.fail)
    .map(([id]) => id)
    .sort();
  const failPart = failing.map((id) => `${axisId}=${id}`).join(', ');
  const passPart = passing.map((id) => `${axisId}=${id}`).join(', ');
  return `fails under ${failPart}, passes under ${passPart}`;
}

/**
 * Prefer per-run fidelity on evidence (authoritative under hybrid backends).
 * Fall back to Axis.fidelity for legacy fixtures that omit RunResult.fidelity.
 */
function resolveFidelity(
  axisId: string,
  registry: Axis[],
  evidence: RunResult[] = [],
): 'native' | 'simulated' | 'unknown' {
  const runs = evidence.filter((r) => r.axisId === axisId && r.fidelity);
  if (runs.length > 0) {
    if (runs.some((r) => r.fidelity === 'simulated')) return 'simulated';
    return 'native';
  }
  const matches = registry.filter((a) => a.id === axisId);
  if (matches.length === 0) return 'unknown';
  if (matches.some((a) => a.fidelity === 'simulated')) return 'simulated';
  return 'native';
}

function simulatedOrUnknownNote(
  axisIds: string[],
  registry: Axis[],
  evidence: RunResult[] = [],
): string {
  const simulated = axisIds.filter(
    (id) => resolveFidelity(id, registry, evidence) === 'simulated',
  );
  const unknown = axisIds.filter(
    (id) => resolveFidelity(id, registry, evidence) === 'unknown',
  );
  const parts: string[] = [];
  if (simulated.length > 0) {
    parts.push(`Simulated evidence only for: ${simulated.join(', ')}.`);
  }
  if (unknown.length > 0) {
    parts.push(
      `Unknown/unregistered axis (fidelity unverified): ${unknown.join(', ')}.`,
    );
  }
  return parts.length > 0 ? ` ${parts.join(' ')}` : '';
}

/**
 * Blindspots from evidence: axes with no completed run, or that cannot be
 * varied (zero variants). Not merely !exercised.
 *
 * When `skip` is set and the matrix was deliberately empty, do NOT list
 * unrelated exercised axes as "unavailable" — they were withheld on purpose.
 * Report the expected axis (with the skip reason) plus other unexercised axes.
 */
export function untestedFromEvidence(
  registry: Axis[],
  results: RunResult[],
  skip?: MatrixSkipContext,
): UntestedAxis[] {
  const completedIds = new Set(results.filter(isCompleted).map((r) => r.axisId));

  // Deliberate empty matrix: expected axis unavailable; others not run on purpose.
  if (skip && results.length === 0) {
    return registry
      .filter((a) => a.id === skip.expectedAxis || !a.exercised)
      .map((a) => ({
        id: a.id,
        label: a.label,
        reason:
          a.id === skip.expectedAxis
            ? skip.reason
            : reasonForAxis(a),
      }));
  }

  return registry
    .filter((a) => !completedIds.has(a.id) || a.variants.length === 0)
    .map((a) => {
      let reason = reasonForAxis(a);
      if (a.variants.length === 0) {
        reason =
          'Axis declares no variants, so nothing can be varied; it cannot localize a failure.';
      } else if (a.exercised && !completedIds.has(a.id)) {
        const ran = results.some((r) => r.axisId === a.id);
        reason = ran
          ? 'Every run of this axis was a harness error; nothing was learned about it.'
          : 'Axis is marked exercised but produced zero runs in this matrix.';
      }
      return { id: a.id, label: a.label, reason };
    });
}

function coverageNote(completed: number, errors: number): string {
  return `${completed} completed, ${errors} harness error${errors === 1 ? '' : 's'}`;
}

/** Rule 7: comparative kinds need ≥2 distinct completed configurations. */
function hasComparison(completed: RunResult[]): boolean {
  return completed.length >= 2 && distinctConfigCount(completed) >= 2;
}

/**
 * Pure. No I/O, no clock, no model calls.
 */
export function computeVerdict(
  results: RunResult[],
  registry: Axis[],
  skip?: MatrixSkipContext,
): Verdict {
  const evidence = [...results];
  const completed = results.filter(isCompleted);
  const fails = completed.filter((r) => r.outcome === 'fail');
  const passes = completed.filter((r) => r.outcome === 'pass');
  const errorCount = results.filter((r) => r.outcome === 'error').length;
  const distinctConfigs = distinctConfigCount(completed);
  const flaky = flakyConfigs(completed);

  // Empty registry: cannot claim reproduction or coverage.
  if (registry.length === 0) {
    let statementEmpty: string;
    if (results.length === 0) {
      statementEmpty =
        'Not proven: no environment was exercised for this repro; nothing was executed.';
    } else if (fails.length > 0) {
      statementEmpty =
        'Not proven: a failure was observed but the axis registry is empty; no environments were declared to compare.';
    } else if (errorCount > 0 && passes.length === 0) {
      statementEmpty =
        'Not proven: no run completed (all were harness errors); nothing was executed that could evidence a bug.';
    } else {
      statementEmpty =
        'Not proven: the axis registry is empty; nothing was declared to compare.';
    }
    return {
      kind: 'not_proven',
      attributedAxes: [],
      statement: statementEmpty,
      untestedAxes: [],
      evidence,
    };
  }

  const untestedAxes = untestedFromEvidence(registry, results, skip);

  let kind: VerdictKind;
  let attributedAxes: string[] = [];
  let statement: string;

  if (completed.length === 0) {
    kind = 'not_proven';
    assertNoSafeProse('Not proven: nothing was executed');
    if (skip && results.length === 0) {
      // Deliberate skip: name the target axis and why — not a broken harness.
      statement =
        `Not proven: this repro targets the ${skip.expectedAxis} axis, which cannot be exercised — ` +
        `${skip.reason.replace(/\.$/, '')}. Unrelated axes were intentionally not run; ` +
        `they cannot evidence a ${skip.expectedAxis}-dependent bug.`;
    } else if (results.length === 0) {
      const ids = untestedAxes.map((a) => a.id);
      statement =
        ids.length > 0
          ? `Not proven: no environment was exercised for this repro; declared but unavailable axes: ${ids.join(', ')}.`
          : 'Not proven: no environment was exercised for this repro; nothing was executed.';
    } else {
      statement =
        'Not proven: no run completed (all were harness errors); nothing was executed that could evidence a bug.';
    }
  } else if (fails.length === 0) {
    kind = 'not_proven';
    assertNoSafeProse('Not proven');
    if (errorCount > 0) {
      statement =
        `Not proven: ${passes.length} environment(s) passed and ${errorCount} did not run (harness error); ` +
        `absence of failure is not evidence of correctness.`;
    } else {
      statement =
        'Not proven: every exercised environment passed; absence of failure is not evidence of correctness.';
    }
  } else {
    // Rule 5: a failure was observed — never not_proven from here.
    const disagreed = disagreeingAxes(completed);
    const canCompare = hasComparison(completed);

    if (disagreed.length > 0 && canCompare) {
      // Rule 7: env_attributed requires ≥2 distinct completed configurations.
      kind = 'env_attributed';
      attributedAxes = disagreed;
      const clauses = attributedAxes.map((id) => axisDirectionClause(id, completed));
      assertNoSafeProse('Environment-attributed');
      statement =
        `Environment-attributed: ${clauses.join('; ')}.` +
        simulatedOrUnknownNote(attributedAxes, registry, evidence) +
        flakyDisclosure(flaky);
    } else if (flaky.length > 0) {
      // Lead with nondeterminism — that is the actionable finding.
      kind = 'reproduced_unattributed';
      const configs = flaky.map((f) => `${f.axisId}=${f.variantId}`).join(', ');
      assertNoSafeProse('Reproduced, unattributed: nondeterministic');
      statement =
        `Reproduced, unattributed: nondeterministic outcomes for ${configs} ` +
        `(same configuration both passed and failed); cannot attribute to an environment ` +
        `(${coverageNote(completed.length, errorCount)}).` +
        simulatedOrUnknownNote(
          [...new Set(flaky.map((f) => f.axisId))],
          registry,
          evidence,
        );
    } else if (passes.length === 0 && canCompare) {
      // True comparative likely_real: every completed failed across ≥2 configs.
      kind = 'likely_real';
      assertNoSafeProse('Likely real: every completed run failed');
      const citedAxes = [...new Set(completed.map((r) => r.axisId))].sort();
      statement =
        `Likely real: all ${completed.length} completed runs failed ` +
        `(${errorCount} harness error${errorCount === 1 ? '' : 's'}); ` +
        `environment does not explain the failure.` +
        simulatedOrUnknownNote(citedAxes, registry, evidence);
    } else if (!canCompare || passes.length === 0) {
      // Too few configurations to compare.
      kind = 'reproduced_unattributed';
      assertNoSafeProse('Reproduced, unattributed: a failure was observed');
      const citedAxes = [...new Set(completed.map((r) => r.axisId))].sort();
      statement =
        `Reproduced, unattributed: a failure was observed but only ${completed.length} completed run(s) ` +
        `across ${distinctConfigs} configuration(s) (${errorCount} harness error${errorCount === 1 ? '' : 's'}); ` +
        `too few configurations to compare environments.` +
        simulatedOrUnknownNote(citedAxes, registry, evidence);
    } else {
      // Mixed outcomes, ≥2 configs, but no within-axis attribution
      // (e.g. disagreeing baselines across axes).
      kind = 'reproduced_unattributed';
      assertNoSafeProse('Reproduced, unattributed');
      const baselineRuns = completed
        .filter((r) => r.isBaseline)
        .slice()
        .sort(compareConfigs);
      const baselineOutcomes = new Set(baselineRuns.map((r) => r.outcome));
      if (baselineRuns.length >= 2 && baselineOutcomes.size > 1) {
        const parts = baselineRuns.map(
          (r) => `${r.axisId}=${r.variantId} ${r.outcome}ed`,
        );
        statement =
          `Reproduced, unattributed: baseline runs disagree (${parts.join('; ')}); ` +
          `base environments are not equivalent or the repro is nondeterministic ` +
          `(${coverageNote(completed.length, errorCount)}).`;
      } else {
        statement =
          `Reproduced, unattributed: failures observed with no within-axis cross-variant disagreement ` +
          `(${coverageNote(completed.length, errorCount)}); ` +
          `cannot localize to a single axis override.`;
      }
    }
  }

  return {
    kind,
    attributedAxes,
    statement,
    untestedAxes,
    evidence,
  };
}
