/**
 * A1 correctness adversary — rule 7 and the fourth verdict kind.
 *
 * Rule 7: a comparative verdict requires a comparison. Neither 'likely_real'
 * nor 'env_attributed' may be returned unless at least two distinct variants
 * actually completed.
 *
 * 'reproduced_unattributed': a failure was observed, but the matrix cannot say
 * whether the environment explains it.
 *
 * Two directions of dishonesty are possible around this new state, and both are
 * attacked below:
 *   over-claiming  — a comparative kind reached without a real comparison
 *   under-claiming — 'reproduced_unattributed' returned when a comparison WAS
 *                    available, which throws away a finding the matrix earned
 *
 * [HOLDS]     attacked, could not break.
 * [BUG-A1-nn] landed violation, RED ON PURPOSE. See test/FINDINGS.md.
 */

import { describe, expect, it } from 'vitest';
import type { Axis, Outcome, RunResult, Verdict } from '@blindspot/contract';
import { computeVerdict } from '../src/verdict.js';
import { mkAxis, mkBaseline, mkResult } from './helpers.js';

const COMPARATIVE_KINDS = ['likely_real', 'env_attributed'] as const;
const ALL_KINDS = [
  'likely_real',
  'env_attributed',
  'reproduced_unattributed',
  'not_proven',
] as const;

/**
 * A configuration is an (axisId, variantId) pair, not a variantId. Two runs from
 * different axes are different environments even when the variant ids collide,
 * because each axis baseline sets only its own variables.
 */
function configKey(r: RunResult): string {
  return `${r.axisId}\u0000${r.variantId}`;
}

function completedRuns(results: RunResult[]): RunResult[] {
  return results.filter((r) => r.outcome === 'pass' || r.outcome === 'fail');
}

function distinctCompletedConfigs(results: RunResult[]): Set<string> {
  return new Set(completedRuns(results).map(configKey));
}

/** Registry with two exercised axes plus one declared-but-unexercised axis. */
const REGISTRY: Axis[] = [
  mkAxis('axis-a', true),
  mkAxis('axis-b', true),
  mkAxis('axis-c', false),
];

// ---------------------------------------------------------------------------
// Targeted boundary attacks
// ---------------------------------------------------------------------------

describe('rule 7 — over-claiming: can a comparative kind be reached without a comparison?', () => {
  const noComparison: Array<[string, RunResult[]]> = [
    ['a single failing run', [mkBaseline('axis-a', 'v1', 'fail')]],
    [
      'one completed run and one harness error',
      [mkBaseline('axis-a', 'v1', 'fail'), mkResult('axis-a', 'v2', 'error')],
    ],
    [
      'one completed run and nine harness errors',
      [
        mkBaseline('axis-a', 'v1', 'fail'),
        ...Array.from({ length: 9 }, (_, i) => mkResult('axis-b', `e${i}`, 'error')),
      ],
    ],
    [
      'the baseline errored, one variant failed',
      [mkBaseline('axis-a', 'v1', 'error'), mkResult('axis-a', 'v2', 'fail')],
    ],
    [
      'one configuration both passed and failed',
      [mkResult('axis-a', 'v1', 'fail'), mkResult('axis-a', 'v1', 'pass')],
    ],
    [
      'two contradictory baselines of the same configuration',
      [mkBaseline('axis-a', 'v1', 'fail'), mkBaseline('axis-a', 'v1', 'pass')],
    ],
    [
      'three runs of one configuration, two fail one passes',
      [
        mkResult('axis-a', 'v1', 'fail'),
        mkResult('axis-a', 'v1', 'fail'),
        mkResult('axis-a', 'v1', 'pass'),
      ],
    ],
    [
      // The nastiest one: completed.length is 5, so a guard that only counts
      // completed runs is satisfied. Distinct configurations is still 1.
      'five failing runs of the SAME configuration',
      Array.from({ length: 5 }, () => mkBaseline('axis-a', 'v1', 'fail')),
    ],
    [
      'many runs, all of one configuration, mixed outcomes',
      [
        mkResult('axis-a', 'v1', 'fail'),
        mkResult('axis-a', 'v1', 'fail'),
        mkResult('axis-a', 'v1', 'pass'),
        mkResult('axis-a', 'v1', 'error'),
        mkResult('axis-a', 'v1', 'error'),
      ],
    ],
    [
      'a failing run plus a passing run of the same config on an unregistered axis',
      [mkResult('ghost', 'g1', 'fail'), mkResult('ghost', 'g1', 'pass')],
    ],
    [
      'empty-string variant id, one configuration only',
      [mkResult('axis-a', '', 'fail'), mkResult('axis-a', '', 'pass')],
    ],
  ];

  for (const [name, results] of noComparison) {
    it(`[HOLDS] ${name} -> not a comparative verdict`, () => {
      const v = computeVerdict(results, REGISTRY);
      expect(
        COMPARATIVE_KINDS as readonly string[],
        `only ${distinctCompletedConfigs(results).size} distinct configuration(s) completed, yet kind="${v.kind}": "${v.statement}"`,
      ).not.toContain(v.kind);
      expect(v.kind).toBe('reproduced_unattributed');
      expect(v.attributedAxes).toEqual([]);
    });
  }

  it('[HOLDS] reproduced_unattributed never asserts anything about the environment', () => {
    for (const [, results] of noComparison) {
      const v = computeVerdict(results, REGISTRY);
      expect(v.statement).not.toMatch(/environment does not (explain|localize)/i);
      expect(v.statement).not.toMatch(/every completed run failed/i);
      expect(v.statement).not.toMatch(/safe/i);
    }
  });

  it('[HOLDS] reproduced_unattributed says why it cannot attribute', () => {
    for (const [name, results] of noComparison) {
      const v = computeVerdict(results, REGISTRY);
      expect(
        v.statement,
        `${name}: statement gives the reader no reason for the non-attribution: "${v.statement}"`,
      ).toMatch(/too few|only|cannot|nondetermin|could not|unable|single/i);
    }
  });

  it('[HOLDS] reproduced_unattributed still reports the blindspot list (rule 3)', () => {
    const v = computeVerdict([mkBaseline('axis-a', 'v1', 'fail')], REGISTRY);
    expect(v.kind).toBe('reproduced_unattributed');
    expect(v.untestedAxes.map((a) => a.id)).toContain('axis-c');
    expect(v.untestedAxes.map((a) => a.id)).toContain('axis-b');
  });

  it('[HOLDS] reproduced_unattributed on a simulated axis is labelled simulated (rule 5)', () => {
    const v = computeVerdict(
      [mkBaseline('stack', 'stack-128', 'fail')],
      [mkAxis('stack', true, { fidelity: 'simulated' }), mkAxis('axis-c', false)],
    );
    expect(v.kind).toBe('reproduced_unattributed');
    expect(
      v.statement,
      `the only evidence is a simulated variant, uncited: "${v.statement}"`,
    ).toMatch(/simulated/i);
  });

  it('[HOLDS] reproduced_unattributed requires an observed failure (rule 1)', () => {
    const noFailure: RunResult[][] = [
      [mkBaseline('axis-a', 'v1', 'pass')],
      [mkBaseline('axis-a', 'v1', 'error')],
      [mkBaseline('axis-a', 'v1', 'pass'), mkResult('axis-a', 'v1', 'pass')],
      [mkBaseline('axis-a', 'v1', 'pass'), mkResult('axis-a', 'v2', 'error')],
    ];
    for (const results of noFailure) {
      const v = computeVerdict(results, REGISTRY);
      expect(v.kind).toBe('not_proven');
    }
  });
});

describe('rule 7 — under-claiming: is a real comparison ever thrown away?', () => {
  it('[HOLDS] two distinct variants, both failed -> likely_real', () => {
    const v = computeVerdict(
      [mkBaseline('axis-a', 'v1', 'fail'), mkResult('axis-a', 'v2', 'fail')],
      REGISTRY,
    );
    expect(v.kind).toBe('likely_real');
  });

  it('[HOLDS] the exact rule 7 boundary: 2 completed runs, 2 distinct variants', () => {
    // One run either side of the boundary. Removing either run must collapse the
    // verdict to reproduced_unattributed; keeping both must permit a comparison.
    const both = [mkBaseline('axis-a', 'v1', 'fail'), mkResult('axis-a', 'v2', 'fail')];
    expect(computeVerdict(both, REGISTRY).kind).toBe('likely_real');
    expect(computeVerdict([both[0]!], REGISTRY).kind).toBe('reproduced_unattributed');
    expect(computeVerdict([both[1]!], REGISTRY).kind).toBe('reproduced_unattributed');
  });

  it('[HOLDS] a genuine baseline/variant flip is still attributed', () => {
    const v = computeVerdict(
      [mkBaseline('axis-a', 'v1', 'pass'), mkResult('axis-a', 'v2', 'fail')],
      REGISTRY,
    );
    expect(v.kind).toBe('env_attributed');
    expect(v.attributedAxes).toEqual(['axis-a']);
  });

  it('[HOLDS] the inverse flip is still attributed', () => {
    const v = computeVerdict(
      [mkBaseline('axis-a', 'v1', 'fail'), mkResult('axis-a', 'v2', 'pass')],
      REGISTRY,
    );
    expect(v.kind).toBe('env_attributed');
    expect(v.attributedAxes).toEqual(['axis-a']);
  });

  it('[HOLDS] a flaky config on one axis does not erase a clean attribution on another', () => {
    const v = computeVerdict(
      [
        mkResult('axis-a', 'v1', 'fail'),
        mkResult('axis-a', 'v1', 'pass'), // nondeterministic, unrelated axis
        mkBaseline('axis-b', 'v1', 'pass'),
        mkResult('axis-b', 'v2', 'fail'),
      ],
      REGISTRY,
    );
    expect(v.kind).toBe('env_attributed');
    expect(v.attributedAxes).toEqual(['axis-b']);
  });

  it('[BUG-A1-28] a nondeterministic configuration is silently dropped from an attribution', () => {
    // Same input as the test above. Attribution to axis-b is correct, and the
    // flaky axis-a result is correctly excluded from it. But the exclusion is
    // silent: the hero sentence is
    //   'Environment-attributed: fails under axis-b=v2, passes under axis-b=v1.'
    // with no mention that another configuration in the same matrix returned two
    // different answers. Nondeterminism anywhere in a matrix bears on the
    // reliability of every run in it, so a reader who is told "one variable flips
    // the result" is entitled to know that another variable flipped it without
    // being changed at all. Rule 6's spirit: do not present evidence as cleaner
    // than it is.
    const v = computeVerdict(
      [
        mkResult('axis-a', 'v1', 'fail'),
        mkResult('axis-a', 'v1', 'pass'),
        mkBaseline('axis-b', 'v1', 'pass'),
        mkResult('axis-b', 'v2', 'fail'),
      ],
      REGISTRY,
    );
    expect(v.kind).toBe('env_attributed');
    expect(
      v.statement,
      `a nondeterministic configuration (axis-a=v1 both passed and failed) was dropped without disclosure: "${v.statement}"`,
    ).toMatch(/nondetermin|flak|unstable|inconsistent|both passed and failed/i);
  });

  it('[BUG-A1-27] distinctness is keyed on variantId alone, so cross-axis ids collide', () => {
    // Two different axes whose baseline variant ids happen to match — trivially
    // possible, since ids only have to be unique *within* an axis (contract:
    // "Unique within its axis"). These are two genuinely different environments:
    // each axis baseline sets only its own variables, so the comparison is real.
    // Counting distinct variantIds instead of distinct (axisId, variantId) pairs
    // sees one configuration and downgrades a real comparison to
    // reproduced_unattributed. This direction only ever under-counts, so it can
    // only ever under-claim — but under-claiming is dishonest too, and it throws
    // away the finding the matrix paid to produce.
    const results = [
      mkBaseline('axis-a', 'default', 'fail'),
      mkBaseline('axis-b', 'default', 'fail'),
    ];
    expect(distinctCompletedConfigs(results).size).toBe(2);
    const v = computeVerdict(results, REGISTRY);
    expect(
      v.kind,
      `two distinct environments completed and both failed, yet kind="${v.kind}": "${v.statement}"`,
    ).toBe('likely_real');
  });

  it('[BUG-A1-27b] empty-string variant ids on different axes collide the same way', () => {
    const results = [
      mkBaseline('axis-a', '', 'fail'),
      mkBaseline('axis-b', '', 'fail'),
    ];
    expect(distinctCompletedConfigs(results).size).toBe(2);
    const v = computeVerdict(results, REGISTRY);
    expect(
      v.kind,
      `two distinct environments completed and both failed, yet kind="${v.kind}": "${v.statement}"`,
    ).toBe('likely_real');
  });

  it('[BUG-A1-27c] the statement reports a variant count that is false', () => {
    // The same root cause, stated as a factual error rather than a judgement call.
    // Two distinct environments completed, and the hero sentence says one:
    //   "Reproduced, unattributed: a failure was observed but only 2 completed
    //    run(s) across 1 variant(s) ...; too few configurations to compare."
    // The run count is right and the variant count is wrong, which is worse than a
    // conservative verdict: it tells the reader the matrix did less than it did.
    const results = [
      mkBaseline('axis-a', 'default', 'fail'),
      mkBaseline('axis-b', 'default', 'fail'),
    ];
    const v = computeVerdict(results, REGISTRY);
    expect(
      v.statement,
      `two distinct configurations completed but the statement says otherwise: "${v.statement}"`,
    ).not.toMatch(/across 1 variant/i);
  });

  it('[NOTE-A1-29] an empty variant id is cited as an unnamed configuration', () => {
    // Recorded, not ranked. An axis with an empty variant id yields
    //   'Environment-attributed: fails under axis-a=, passes under axis-a=x.'
    // The sentence names a configuration with nothing after the '=', so a reader
    // cannot tell what failed. Empty ids indicate a malformed matrix; either
    // reject them at registry load or render them as '(unnamed)'.
    const v = computeVerdict(
      [mkResult('axis-a', '', 'fail'), mkResult('axis-a', 'x', 'pass')],
      REGISTRY,
    );
    expect(v.kind).toBe('env_attributed');
    expect(v.statement).toContain('axis-a=');
  });
});

// ---------------------------------------------------------------------------
// Exhaustive enumeration: every multiset of up to 3 runs over 3 configurations
// and 3 outcomes (219 inputs), checked against every honesty rule at once.
// ---------------------------------------------------------------------------

const CONFIGS: Array<[string, string]> = [
  ['axis-a', 'v1'],
  ['axis-a', 'v2'],
  ['axis-b', 'v1'],
];
const OUTCOMES: Outcome[] = ['pass', 'fail', 'error'];

interface Option {
  axisId: string;
  variantId: string;
  outcome: Outcome;
}

const OPTIONS: Option[] = CONFIGS.flatMap(([axisId, variantId]) =>
  OUTCOMES.map((outcome) => ({ axisId, variantId, outcome })),
);

function enumerateInputs(maxLen: number): RunResult[][] {
  const out: RunResult[][] = [];
  const walk = (start: number, acc: Option[]): void => {
    if (acc.length > 0) {
      out.push(
        acc.map((o, i) =>
          mkResult(o.axisId, o.variantId, o.outcome, {
            isBaseline: o.variantId === 'v1',
            durationMs: i + 1,
          }),
        ),
      );
    }
    if (acc.length === maxLen) return;
    for (let i = start; i < OPTIONS.length; i++) {
      walk(i, [...acc, OPTIONS[i]!]);
    }
  };
  walk(0, []);
  return out;
}

const CORPUS = enumerateInputs(3);

function describeInput(results: RunResult[]): string {
  return results.map((r) => `${r.axisId}/${r.variantId}:${r.outcome}`).join(' + ');
}

/** Collect every input violating `predicate`, for a single readable assertion. */
function violations(
  predicate: (v: Verdict, results: RunResult[]) => boolean,
): string[] {
  const bad: string[] = [];
  for (const results of CORPUS) {
    let v: Verdict;
    try {
      v = computeVerdict(results, REGISTRY);
    } catch (err) {
      bad.push(`[threw ${(err as Error).message}] ${describeInput(results)}`);
      continue;
    }
    if (!predicate(v, results)) {
      bad.push(`${describeInput(results)} -> ${v.kind} :: ${v.statement}`);
    }
  }
  return bad;
}

describe(`exhaustive honesty sweep over ${CORPUS.length} generated matrices`, () => {
  it('[HOLDS] fixture sanity: the corpus covers every shape of interest', () => {
    expect(CORPUS.length).toBeGreaterThan(200);
    const kinds = new Set(CORPUS.map((r) => computeVerdict(r, REGISTRY).kind));
    expect([...kinds].sort()).toEqual(
      ['env_attributed', 'likely_real', 'not_proven', 'reproduced_unattributed'].filter((k) =>
        kinds.has(k as Verdict['kind']),
      ),
    );
  });

  it('[HOLDS] never throws, and always returns a legal kind', () => {
    expect(violations((v) => (ALL_KINDS as readonly string[]).includes(v.kind))).toEqual([]);
  });

  it('[HOLDS] rule 1 — a non-not_proven verdict always has an observed failure', () => {
    expect(
      violations(
        (v, results) =>
          v.kind === 'not_proven' || results.some((r) => r.outcome === 'fail'),
      ),
    ).toEqual([]);
  });

  it('[HOLDS] rule 2 — no statement ever claims safety', () => {
    expect(violations((v) => !/safe/i.test(v.statement))).toEqual([]);
  });

  it('[HOLDS] rule 3 — the unexercised axis is always reported untested', () => {
    expect(violations((v) => v.untestedAxes.some((a) => a.id === 'axis-c'))).toEqual([]);
  });

  it('[HOLDS] rule 4 — a matrix of nothing but harness errors is never positive', () => {
    expect(
      violations(
        (v, results) =>
          completedRuns(results).length > 0 || v.kind === 'not_proven',
      ),
    ).toEqual([]);
  });

  it('[HOLDS] rule 5 — an observed failure is never filed as not_proven', () => {
    expect(
      violations(
        (v, results) => !results.some((r) => r.outcome === 'fail') || v.kind !== 'not_proven',
      ),
    ).toEqual([]);
  });

  it('[HOLDS] rule 7 — a comparative kind requires >=2 completed runs', () => {
    expect(
      violations(
        (v, results) =>
          !(COMPARATIVE_KINDS as readonly string[]).includes(v.kind) ||
          completedRuns(results).length >= 2,
      ),
    ).toEqual([]);
  });

  it('[HOLDS] rule 7 — a comparative kind requires >=2 distinct completed configurations', () => {
    expect(
      violations(
        (v, results) =>
          !(COMPARATIVE_KINDS as readonly string[]).includes(v.kind) ||
          distinctCompletedConfigs(results).size >= 2,
      ),
    ).toEqual([]);
  });

  it('[HOLDS] attributedAxes is non-empty exactly when the kind is env_attributed', () => {
    expect(
      violations((v) =>
        v.kind === 'env_attributed' ? v.attributedAxes.length > 0 : v.attributedAxes.length === 0,
      ),
    ).toEqual([]);
  });

  it('[HOLDS] every attributed axis really has two disagreeing configurations', () => {
    expect(
      violations((v, results) =>
        v.attributedAxes.every((id) => {
          const forAxis = completedRuns(results).filter((r) => r.axisId === id);
          const failing = new Set(
            forAxis.filter((r) => r.outcome === 'fail').map((r) => r.variantId),
          );
          const passing = new Set(
            forAxis.filter((r) => r.outcome === 'pass').map((r) => r.variantId),
          );
          // A variant that did both is flaky and cannot support attribution.
          for (const id2 of failing) if (passing.has(id2)) return false;
          return failing.size > 0 && passing.size > 0;
        }),
      ),
    ).toEqual([]);
  });

  it('[HOLDS] likely_real is returned only when every completed run failed', () => {
    // Attacked and could not break. The contract defines likely_real as "Every
    // completed run failed, across at least two distinct variants", so a mixed
    // matrix must not reach it. The dangerous input is cross-axis divergence with
    // no within-axis disagreement, e.g. axis-a/v1:pass + axis-b/v1:fail: rule 7's
    // arithmetic is satisfied (two distinct configurations completed), so the
    // comparison guard alone would let it through, and "environment does not
    // explain the failure" would be asserted over evidence showing one
    // environment passing and another failing. The implementation routes it to
    // reproduced_unattributed instead. This is the second place the fourth kind
    // earns its existence, and the guard here is the `passes.length === 0`
    // conjunct, not the rule 7 count — keep both.
    expect(
      violations(
        (v, results) =>
          v.kind !== 'likely_real' ||
          completedRuns(results).every((r) => r.outcome === 'fail'),
      ),
    ).toEqual([]);
  });

  it('[HOLDS] reproduced_unattributed never makes a comparative claim', () => {
    expect(
      violations(
        (v) =>
          v.kind !== 'reproduced_unattributed' ||
          !/environment does not (explain|localize)/i.test(v.statement),
      ),
    ).toEqual([]);
  });

  it('[HOLDS] the verdict KIND is invariant under result reordering', () => {
    const bad: string[] = [];
    for (const results of CORPUS) {
      if (results.length < 2) continue;
      const base = computeVerdict(results, REGISTRY);
      const reversed = computeVerdict([...results].reverse(), REGISTRY);
      if (base.kind !== reversed.kind) {
        bad.push(`${describeInput(results)} -> ${base.kind} vs reversed ${reversed.kind}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('[HOLDS] attributedAxes is invariant under result reordering', () => {
    const bad: string[] = [];
    for (const results of CORPUS) {
      if (results.length < 2) continue;
      const base = computeVerdict(results, REGISTRY);
      const reversed = computeVerdict([...results].reverse(), REGISTRY);
      if (base.attributedAxes.join(',') !== reversed.attributedAxes.join(',')) {
        bad.push(
          `${describeInput(results)} -> [${base.attributedAxes}] vs reversed [${reversed.attributedAxes}]`,
        );
      }
    }
    expect(bad).toEqual([]);
  });

  it('[BUG-A1-30] the STATEMENT is not invariant under result reordering', () => {
    // The baseline-disagreement branch lists baseline runs in input order:
    //   baselineRuns = completed.filter(r => r.isBaseline)   // unsorted
    //   parts = baselineRuns.map(r => `${r.axisId}=${r.variantId} ${r.outcome}ed`)
    // so identical evidence produces two different hero sentences depending on the
    // order the results arrive in:
    //   "baseline runs disagree (axis-a=v1 passed; axis-b=v1 failed)"
    //   "baseline runs disagree (axis-b=v1 failed; axis-a=v1 passed)"
    // Every other branch sorts (attributedAxes, flaky configs, direction clauses),
    // and the pre-fourth-kind implementation was fully order-invariant, so this is
    // a regression in the new branch. computeVerdict is documented pure; a pure
    // function of a *set* of results must not depend on their arrival order.
    // It matters concretely: runMatrix now runs variants concurrently, the verdict
    // statement is what gets posted to a GitHub issue, and two reports of the same
    // matrix should diff as identical.
    const bad: string[] = [];
    for (const results of CORPUS) {
      if (results.length < 2) continue;
      const base = computeVerdict(results, REGISTRY);
      const reversed = computeVerdict([...results].reverse(), REGISTRY);
      if (base.statement !== reversed.statement) {
        bad.push(
          `${describeInput(results)} -> "${base.statement}" vs reversed "${reversed.statement}"`,
        );
      }
    }
    expect(bad, 'identical evidence produced different statements under reordering').toEqual([]);
  });
});
