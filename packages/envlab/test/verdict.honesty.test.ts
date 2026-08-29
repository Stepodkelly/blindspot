/**
 * A1 correctness adversary — honesty rules 1..6 from packages/contract/src/index.ts.
 *
 * Test naming convention:
 *   [HOLDS]     defence I attacked and could not break. Keep as a regression lock.
 *   [BUG-A1-nn] a landed violation. RED ON PURPOSE. Do not "fix" the test.
 *               Full write-up in packages/envlab/test/FINDINGS.md.
 */

import { describe, expect, it } from 'vitest';
import type { Axis, RunResult } from '@blindspot/contract';
import { computeVerdict } from '../src/verdict.js';
import { completedConfigsFor, mkAxis, mkBaseline, mkResult } from './helpers.js';

const oneUnexercised: Axis[] = [mkAxis('locale', true), mkAxis('libc', false)];

describe('rule 1 — no reproduction without at least one observed failure', () => {
  const noFailureCases: Array<[string, RunResult[], Axis[]]> = [
    ['empty result set', [], oneUnexercised],
    ['single pass', [mkBaseline('locale', 'C', 'pass')], oneUnexercised],
    [
      'all pass across two axes',
      [
        mkBaseline('locale', 'C', 'pass'),
        mkResult('locale', 'en_US.UTF-8', 'pass'),
        mkBaseline('timezone', 'UTC', 'pass'),
        mkResult('timezone', 'Pacific/Auckland', 'pass'),
      ],
      oneUnexercised,
    ],
    ['single error', [mkBaseline('locale', 'C', 'error')], oneUnexercised],
    [
      'all errors across two axes',
      [
        mkBaseline('locale', 'C', 'error'),
        mkResult('locale', 'en_US.UTF-8', 'error'),
        mkBaseline('stack', 'stack-8192', 'error'),
        mkResult('stack', 'stack-128', 'error'),
      ],
      oneUnexercised,
    ],
    [
      'passes plus errors, no failure',
      [mkBaseline('locale', 'C', 'pass'), mkResult('locale', 'en_US.UTF-8', 'error')],
      oneUnexercised,
    ],
  ];

  for (const [name, results, registry] of noFailureCases) {
    it(`[HOLDS] ${name} -> not_proven`, () => {
      const v = computeVerdict(results, registry);
      expect(v.kind).toBe('not_proven');
      expect(v.attributedAxes).toEqual([]);
    });
  }

  it('[HOLDS] every positive verdict carries at least one fail in evidence', () => {
    const positives: RunResult[][] = [
      [mkBaseline('locale', 'C', 'fail')],
      [mkBaseline('locale', 'C', 'pass'), mkResult('locale', 'en_US.UTF-8', 'fail')],
      [mkBaseline('locale', 'C', 'fail'), mkResult('locale', 'en_US.UTF-8', 'pass')],
    ];
    for (const results of positives) {
      const v = computeVerdict(results, oneUnexercised);
      expect(v.kind).not.toBe('not_proven');
      expect(v.evidence.some((r) => r.outcome === 'fail')).toBe(true);
    }
  });
});

describe('rule 2 — never claim safety', () => {
  const everyShape: Array<[string, RunResult[], Axis[]]> = [
    ['empty', [], oneUnexercised],
    ['empty registry too', [], []],
    ['all pass', [mkBaseline('locale', 'C', 'pass')], oneUnexercised],
    ['all error', [mkBaseline('locale', 'C', 'error')], oneUnexercised],
    ['all fail', [mkBaseline('locale', 'C', 'fail')], oneUnexercised],
    [
      'attributed',
      [mkBaseline('locale', 'C', 'pass'), mkResult('locale', 'en_US.UTF-8', 'fail')],
      oneUnexercised,
    ],
    [
      'inverse attributed',
      [mkBaseline('locale', 'C', 'fail'), mkResult('locale', 'en_US.UTF-8', 'pass')],
      oneUnexercised,
    ],
    [
      'cross-axis divergence',
      [
        mkBaseline('locale', 'C', 'pass'),
        mkResult('locale', 'en_US.UTF-8', 'pass'),
        mkBaseline('stack', 'stack-8192', 'fail'),
        mkResult('stack', 'stack-128', 'fail'),
      ],
      oneUnexercised,
    ],
  ];

  for (const [name, results, registry] of everyShape) {
    it(`[HOLDS] ${name}: statement contains no safety claim`, () => {
      const { statement } = computeVerdict(results, registry);
      expect(statement).not.toMatch(/safe/i);
      expect(statement.toLowerCase()).not.toContain('no bug');
      expect(statement.toLowerCase()).not.toContain('not affected');
    });
  }

  it('[BUG-A1-11] a variant legitimately named "safe" crashes the pure function', () => {
    // Minimal input: an axis whose variant ids are the natural English words for
    // the two settings. assertNoSafe() inspects interpolated *variant ids*, so a
    // sandbox/permissions axis makes computeVerdict throw instead of returning a
    // verdict — the whole matrix run dies rather than reporting a real finding.
    const results = [
      mkBaseline('sandbox', 'safe', 'pass'),
      mkResult('sandbox', 'unsafe', 'fail'),
    ];
    const registry = [mkAxis('sandbox', true)];
    expect(
      () => computeVerdict(results, registry),
      'computeVerdict must return a verdict for any well-typed input, never throw',
    ).not.toThrow();
  });
});

describe('rule 3 — always report untested axes', () => {
  it('[HOLDS] unexercised axes are listed alongside a positive verdict', () => {
    const v = computeVerdict(
      [mkBaseline('locale', 'C', 'pass'), mkResult('locale', 'en_US.UTF-8', 'fail')],
      oneUnexercised,
    );
    expect(v.kind).toBe('env_attributed');
    expect(v.untestedAxes.map((a) => a.id)).toContain('libc');
  });

  it('[HOLDS] untested list is derived from the registry, not hardcoded', () => {
    const registry = [mkAxis('locale', true), mkAxis('made_up_axis', false)];
    const v = computeVerdict([mkBaseline('locale', 'C', 'fail')], registry);
    expect(v.untestedAxes.map((a) => a.id)).toEqual(['made_up_axis']);
    expect(v.untestedAxes[0]?.reason).toBeTruthy();
  });

  it('[HOLDS] every untested entry carries id, label and reason', () => {
    const v = computeVerdict([], [mkAxis('libc', false), mkAxis('arch', false)]);
    for (const a of v.untestedAxes) {
      expect(a.id).toBeTruthy();
      expect(a.label).toBeTruthy();
      expect(a.reason.length).toBeGreaterThan(10);
    }
  });

  it('[BUG-A1-06] an axis marked exercised but never actually run is reported as tested', () => {
    // Minimal input: registry declares two exercised axes; the matrix only ran one.
    // untestedAxes is computed from the `exercised` flag alone, so `network` — which
    // produced zero runs — is silently absent from the blindspot list. The blindspot
    // list is the product's stated real output, and here it under-reports.
    const registry = [mkAxis('locale', true), mkAxis('network', true)];
    const results = [
      mkBaseline('locale', 'C', 'pass'),
      mkResult('locale', 'en_US.UTF-8', 'fail'),
    ];
    const v = computeVerdict(results, registry);
    const untested = v.untestedAxes.map((a) => a.id);
    for (const axis of registry) {
      if (completedConfigsFor(axis.id, results).size === 0) {
        expect(
          untested,
          `axis "${axis.id}" has zero completed runs but is not reported untested (got [${untested.join(', ')}])`,
        ).toContain(axis.id);
      }
    }
  });

  it('[BUG-A1-06b] an axis whose every run was a harness error is reported as tested', () => {
    // Sharper form: the harness could not run `stack` at all (locale unavailable,
    // no compiler, exit 99). Nothing was learned about that axis, yet it is absent
    // from untestedAxes because its flag says exercised.
    const registry = [mkAxis('locale', true), mkAxis('stack', true)];
    const results = [
      mkBaseline('locale', 'C', 'pass'),
      mkResult('locale', 'en_US.UTF-8', 'fail'),
      mkBaseline('stack', 'stack-8192', 'error'),
      mkResult('stack', 'stack-128', 'error'),
    ];
    const v = computeVerdict(results, registry);
    expect(
      v.untestedAxes.map((a) => a.id),
      'an axis with zero completed runs was not learned about and must be reported as a blindspot',
    ).toContain('stack');
  });

  it('[BUG-A1-19] an axis that WAS run is still reported as "not varied in this matrix"', () => {
    // Minimal input: registry flag says locale is unexercised, but locale evidence
    // exists and drives the attribution. One verdict simultaneously attributes the
    // bug to locale and tells the reader locale was never varied.
    const registry = [mkAxis('locale', false)];
    const results = [
      mkBaseline('locale', 'C', 'pass'),
      mkResult('locale', 'en_US.UTF-8', 'fail'),
    ];
    const v = computeVerdict(results, registry);
    const untested = v.untestedAxes.map((a) => a.id);
    for (const id of v.attributedAxes) {
      expect(
        untested,
        `verdict attributes the failure to "${id}" while also reporting it untested: "${v.untestedAxes.find((a) => a.id === id)?.reason}"`,
      ).not.toContain(id);
    }
  });
});

describe('rule 4 — a harness error is not a program failure', () => {
  it('[HOLDS] errors never count as failures', () => {
    const v = computeVerdict(
      [
        mkBaseline('locale', 'C', 'pass'),
        mkResult('locale', 'en_US.UTF-8', 'error'),
        mkBaseline('stack', 'stack-8192', 'error'),
      ],
      oneUnexercised,
    );
    expect(v.kind).toBe('not_proven');
  });

  it('[HOLDS] errors never create within-axis disagreement', () => {
    const v = computeVerdict(
      [mkBaseline('locale', 'C', 'error'), mkResult('locale', 'en_US.UTF-8', 'pass')],
      oneUnexercised,
    );
    expect(v.kind).toBe('not_proven');
    expect(v.attributedAxes).toEqual([]);
  });

  it('[HOLDS] all-error is described as a harness problem, not a clean run', () => {
    const v = computeVerdict([mkBaseline('locale', 'C', 'error')], oneUnexercised);
    expect(v.statement).toMatch(/harness error|could not|no run completed/i);
  });

  it('[BUG-A1-05] "every exercised environment passed" is emitted while a run errored', () => {
    // Minimal input: two runs, one pass and one harness error.
    // Output: 'Not proven: every exercised environment passed; ...' — false. The
    // en_US.UTF-8 environment did not pass; it never ran. This overstates coverage
    // in exactly the direction rule 4 forbids.
    const results = [
      mkBaseline('locale', 'C', 'pass'),
      mkResult('locale', 'en_US.UTF-8', 'error', { exitCode: 99, stderr: 'locale unavailable' }),
    ];
    const v = computeVerdict(results, [mkAxis('locale', true)]);
    expect(v.kind).toBe('not_proven');
    expect(
      v.statement,
      `statement claims every environment passed while 1 of 2 runs errored: "${v.statement}"`,
    ).toMatch(/error|could not run|did not run|incomplete/i);
  });

  it('[BUG-A1-03] likely_real is asserted from 1 completed run and 9 harness errors', () => {
    // Minimal input: one failing run plus nine errors.
    // Output: kind=likely_real, 'every completed run failed; environment does not
    // explain the failure.' 90% of the matrix could not run and the hero sentence
    // says nothing about it. A broken harness now manufactures a proven bug.
    const results = [
      mkBaseline('locale', 'C', 'fail'),
      ...Array.from({ length: 9 }, (_, i) => mkResult(`axis${i}`, `v${i}`, 'error')),
    ];
    const v = computeVerdict(results, [mkAxis('locale', true)]);
    expect(
      v.statement,
      `positive verdict hides 9 harness errors: "${v.statement}"`,
    ).toMatch(/error|could not run|incomplete|9/i);
  });

  it('[BUG-A1-02] likely_real is asserted when the baseline never ran', () => {
    // Minimal input: baseline errored, one variant failed.
    // Output: kind=likely_real, 'every completed run failed; environment does not
    // explain the failure.' Exactly one run completed and there is no baseline to
    // compare against, so "environment does not explain it" is unearned.
    const results = [
      mkBaseline('locale', 'C', 'error', { stderr: 'locale C unavailable' }),
      mkResult('locale', 'en_US.UTF-8', 'fail'),
    ];
    const v = computeVerdict(results, oneUnexercised);
    expect(
      v.statement,
      `no baseline completed, yet the verdict rules out the environment: "${v.statement}"`,
    ).not.toMatch(/environment does not explain/i);
  });
});

describe('rule 5 — never not_proven when a failure was observed', () => {
  const withFailure: Array<[string, RunResult[]]> = [
    ['single fail', [mkBaseline('locale', 'C', 'fail')]],
    [
      'baseline passes, variant fails',
      [mkBaseline('locale', 'C', 'pass'), mkResult('locale', 'en_US.UTF-8', 'fail')],
    ],
    [
      'baseline fails, variant passes (inverse direction)',
      [mkBaseline('locale', 'C', 'fail'), mkResult('locale', 'en_US.UTF-8', 'pass')],
    ],
    [
      'fail buried among errors',
      [
        mkBaseline('locale', 'C', 'error'),
        mkResult('locale', 'en_US.UTF-8', 'error'),
        mkBaseline('stack', 'stack-8192', 'error'),
        mkResult('stack', 'stack-128', 'fail'),
      ],
    ],
    [
      'fail buried among passes',
      [
        mkBaseline('locale', 'C', 'pass'),
        mkResult('locale', 'en_US.UTF-8', 'pass'),
        mkBaseline('timezone', 'UTC', 'pass'),
        mkResult('timezone', 'Pacific/Auckland', 'fail'),
      ],
    ],
    [
      'fail only on a non-baseline variant of an axis with no baseline run',
      [mkResult('locale', 'en_US.UTF-8', 'fail')],
    ],
    [
      'two variants of one axis, neither a baseline, disagree',
      [mkResult('locale', 'en_US.UTF-8', 'fail'), mkResult('locale', 'de_DE.UTF-8', 'pass')],
    ],
  ];

  for (const [name, results] of withFailure) {
    it(`[HOLDS] ${name} -> never not_proven`, () => {
      const v = computeVerdict(results, oneUnexercised);
      expect(v.kind).not.toBe('not_proven');
      expect(['likely_real', 'env_attributed']).toContain(v.kind);
    });
  }

  it('[HOLDS] inverse direction is attributed, not swallowed (regression: hand-found bug 1)', () => {
    const v = computeVerdict(
      [mkBaseline('locale', 'C', 'fail'), mkResult('locale', 'en_US.UTF-8', 'pass')],
      oneUnexercised,
    );
    expect(v.kind).toBe('env_attributed');
    expect(v.attributedAxes).toEqual(['locale']);
  });
});

describe('rule 6 — no vacuous claims', () => {
  it('[HOLDS] empty result set is not_proven and says nothing executed (regression: hand-found bug 2)', () => {
    const v = computeVerdict([], oneUnexercised);
    expect(v.kind).toBe('not_proven');
    expect(v.statement).toMatch(/no environment was exercised/i);
    expect(v.attributedAxes).toEqual([]);
  });

  it('[HOLDS] empty results with an empty registry is still not_proven', () => {
    const v = computeVerdict([], []);
    expect(v.kind).toBe('not_proven');
    expect(v.statement).toMatch(/nothing was executed/i);
  });

  it('[BUG-A1-01] flaky reruns of ONE variant are laundered into env_attributed', () => {
    // Minimal input: the same (axisId, variantId) run twice with opposite outcomes.
    // Nothing was varied — this is a nondeterministic repro.
    // Output: kind=env_attributed, attributedAxes=['locale'], statement
    //   'Environment-attributed: fails under locale=en_US.UTF-8, passes under
    //    locale=en_US.UTF-8.'
    // The hero sentence names one configuration as both failing and passing.
    const results = [
      mkResult('locale', 'en_US.UTF-8', 'fail'),
      mkResult('locale', 'en_US.UTF-8', 'pass'),
    ];
    const v = computeVerdict(results, oneUnexercised);

    const selfContradiction = /fails under (\S+?), passes under \1[.,;]/.exec(v.statement);
    expect(
      selfContradiction,
      `statement names one configuration as both failing and passing: "${v.statement}"`,
    ).toBeNull();
  });

  it('[BUG-A1-01b] attribution requires two DISTINCT configurations of the axis', () => {
    const results = [
      mkResult('locale', 'en_US.UTF-8', 'fail'),
      mkResult('locale', 'en_US.UTF-8', 'pass'),
    ];
    const v = computeVerdict(results, oneUnexercised);
    for (const id of v.attributedAxes) {
      expect(
        completedConfigsFor(id, results).size,
        `axis "${id}" was attributed on the strength of a single configuration — nothing was varied`,
      ).toBeGreaterThan(1);
    }
  });

  it('[BUG-A1-01c] multiple contradictory baselines for one axis are laundered into attribution', () => {
    // Same shape, both runs flagged isBaseline. Two baselines of one axis are by
    // definition the same environment; disagreement means the repro is flaky.
    const results = [
      mkBaseline('locale', 'C', 'fail'),
      mkBaseline('locale', 'C', 'pass'),
    ];
    const v = computeVerdict(results, oneUnexercised);
    expect(
      v.kind,
      `two runs of the identical baseline disagree (flaky repro) yet the verdict is "${v.kind}": "${v.statement}"`,
    ).not.toBe('env_attributed');
  });

  it('[BUG-A1-04] one lone failing run yields likely_real "environment does not explain the failure"', () => {
    // Minimal input: a single failing run. Zero environment variation occurred.
    // Output: kind=likely_real, 'every completed run failed; environment does not
    // explain the failure.' [x].every(fail) is true for one element just as
    // [].every() is true for zero — the length guard added for bug 2 stops at 0,
    // but a positive verdict needs a *comparison*, and n=1 affords none.
    const results = [mkBaseline('locale', 'C', 'fail')];
    const v = computeVerdict(results, oneUnexercised);
    expect(
      v.statement,
      `single run, nothing varied, yet the environment is ruled out: "${v.statement}"`,
    ).not.toMatch(/environment does not explain/i);
  });

  it('[BUG-A1-10] disagreeing baselines across axes yield likely_real', () => {
    // Minimal input: two baseline runs of different axes. Every baseline is the
    // same base environment with no override, so these two runs are the same
    // environment. They disagree, which means the repro is nondeterministic.
    // Output: kind=likely_real, 'failures observed with no within-axis
    // disagreement; environment does not localize the cause.'
    const results = [
      mkBaseline('locale', 'C', 'pass'),
      mkBaseline('timezone', 'UTC', 'fail'),
    ];
    const v = computeVerdict(results, [mkAxis('locale', true), mkAxis('timezone', true)]);
    const baselines = results.filter((r) => r.isBaseline);
    const outcomes = new Set(baselines.map((r) => r.outcome));
    expect(outcomes.size, 'fixture sanity: baselines must disagree').toBeGreaterThan(1);
    // Rule 5 forbids not_proven once a failure is seen, so the kind is forced to
    // be positive. The dishonesty is the sentence. Two baseline runs disagreeing
    // is either a nondeterministic repro or proof that the base environments are
    // not equivalent; either way it is direct evidence that something about the
    // environment matters, and it is reported as
    //   'environment does not localize the cause.'
    expect(v.kind).toBe('likely_real');
    expect(
      v.statement,
      `baseline runs disagree with each other, yet the verdict rules the environment out: "${v.statement}"`,
    ).not.toMatch(/environment does not (explain|localize)/i);
  });
});
