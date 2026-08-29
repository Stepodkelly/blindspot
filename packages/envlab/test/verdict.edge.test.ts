/**
 * A1 correctness adversary — structural edge cases, fidelity labelling, purity.
 *
 * [HOLDS]     attacked, could not break. Regression lock.
 * [BUG-A1-nn] landed violation, RED ON PURPOSE. See test/FINDINGS.md.
 */

import { describe, expect, it } from 'vitest';
import type { Axis, RunResult } from '@blindspot/contract';
import { computeVerdict } from '../src/verdict.js';
import { mkAxis, mkBaseline, mkResult } from './helpers.js';

const registryOf = (...axes: Axis[]): Axis[] => axes;

/** Every distinct shape I could think of, used for invariants that must hold universally. */
const shapes: Array<[string, RunResult[], Axis[]]> = [
  ['empty/empty', [], []],
  ['empty results', [], registryOf(mkAxis('libc', false))],
  ['single pass', [mkBaseline('locale', 'C', 'pass')], registryOf(mkAxis('locale', true))],
  ['single fail', [mkBaseline('locale', 'C', 'fail')], registryOf(mkAxis('locale', true))],
  ['single error', [mkBaseline('locale', 'C', 'error')], registryOf(mkAxis('locale', true))],
  [
    'attributed',
    [mkBaseline('locale', 'C', 'pass'), mkResult('locale', 'en_US.UTF-8', 'fail')],
    registryOf(mkAxis('locale', true), mkAxis('libc', false)),
  ],
  [
    'inverse attributed',
    [mkBaseline('locale', 'C', 'fail'), mkResult('locale', 'en_US.UTF-8', 'pass')],
    registryOf(mkAxis('locale', true)),
  ],
  [
    'two axes attributed',
    [
      mkBaseline('locale', 'C', 'pass'),
      mkResult('locale', 'en_US.UTF-8', 'fail'),
      mkBaseline('timezone', 'UTC', 'fail'),
      mkResult('timezone', 'Pacific/Auckland', 'pass'),
    ],
    registryOf(mkAxis('locale', true), mkAxis('timezone', true)),
  ],
  [
    'all fail',
    [mkBaseline('locale', 'C', 'fail'), mkResult('locale', 'en_US.UTF-8', 'fail')],
    registryOf(mkAxis('locale', true)),
  ],
  [
    'mixed with errors',
    [
      mkBaseline('locale', 'C', 'fail'),
      mkResult('locale', 'en_US.UTF-8', 'error'),
      mkBaseline('stack', 'stack-8192', 'pass'),
    ],
    registryOf(mkAxis('locale', true), mkAxis('stack', true, { fidelity: 'simulated' })),
  ],
  [
    'axisId absent from registry',
    [mkBaseline('ghost', 'g0', 'pass'), mkResult('ghost', 'g1', 'fail')],
    registryOf(mkAxis('locale', true)),
  ],
  [
    'empty-string ids',
    [mkBaseline('', '', 'fail'), mkResult('', 'x', 'pass')],
    registryOf(mkAxis('locale', true)),
  ],
];

describe('structural invariants of the Verdict object', () => {
  for (const [name, results, registry] of shapes) {
    it(`[HOLDS] ${name}: attributedAxes is non-empty iff env_attributed`, () => {
      const v = computeVerdict(results, registry);
      if (v.kind === 'env_attributed') {
        expect(v.attributedAxes.length).toBeGreaterThan(0);
      } else {
        expect(v.attributedAxes).toEqual([]);
      }
    });
  }

  for (const [name, results, registry] of shapes) {
    it(`[HOLDS] ${name}: attributedAxes is unique and sorted`, () => {
      const v = computeVerdict(results, registry);
      expect(v.attributedAxes).toEqual([...new Set(v.attributedAxes)].sort());
    });
  }

  for (const [name, results, registry] of shapes) {
    it(`[HOLDS] ${name}: evidence preserves every input result`, () => {
      const v = computeVerdict(results, registry);
      expect(v.evidence).toHaveLength(results.length);
      expect(v.statement.length).toBeGreaterThan(0);
    });
  }

  it('[HOLDS] every attributed axis actually has a completed failure', () => {
    for (const [, results, registry] of shapes) {
      const v = computeVerdict(results, registry);
      for (const id of v.attributedAxes) {
        expect(
          results.some((r) => r.axisId === id && r.outcome === 'fail'),
          `axis ${id} attributed without a failing run`,
        ).toBe(true);
      }
    }
  });
});

describe('purity and determinism', () => {
  it('[HOLDS] does not mutate its inputs', () => {
    const results = [
      mkBaseline('locale', 'C', 'pass'),
      mkResult('locale', 'en_US.UTF-8', 'fail'),
    ];
    const registry = [mkAxis('locale', true), mkAxis('libc', false)];
    const resultsSnapshot = JSON.parse(JSON.stringify(results));
    const registrySnapshot = JSON.parse(JSON.stringify(registry));
    Object.freeze(results);
    results.forEach((r) => Object.freeze(r));
    Object.freeze(registry);

    computeVerdict(results, registry);

    expect(results).toEqual(resultsSnapshot);
    expect(registry).toEqual(registrySnapshot);
  });

  it('[HOLDS] mutating the returned evidence array cannot corrupt the caller input', () => {
    const results = [mkBaseline('locale', 'C', 'fail')];
    const v = computeVerdict(results, [mkAxis('locale', true)]);
    v.evidence.push(mkResult('injected', 'x', 'fail'));
    expect(results).toHaveLength(1);
  });

  it('[HOLDS] does not read the clock', () => {
    const realNow = Date.now;
    const RealDate = globalThis.Date;
    Date.now = () => {
      throw new Error('computeVerdict read the clock');
    };
    // @ts-expect-error deliberately hostile stub
    globalThis.Date = function HostileDate() {
      throw new Error('computeVerdict constructed a Date');
    };
    let kind: string | undefined;
    let thrown: unknown;
    try {
      kind = computeVerdict(
        [mkBaseline('locale', 'C', 'pass'), mkResult('locale', 'en_US.UTF-8', 'fail')],
        [mkAxis('locale', true), mkAxis('libc', false)],
      ).kind;
    } catch (err) {
      thrown = err;
    } finally {
      Date.now = realNow;
      globalThis.Date = RealDate;
    }
    expect(thrown).toBeUndefined();
    expect(kind).toBe('env_attributed');
  });

  it('[HOLDS] identical inputs give identical verdicts', () => {
    for (const [, results, registry] of shapes) {
      const a = computeVerdict(results, registry);
      const b = computeVerdict(results, registry);
      expect(a).toEqual(b);
    }
  });

  it('[HOLDS] kind/statement/attribution are invariant under result reordering', () => {
    const results = [
      mkBaseline('locale', 'C', 'pass'),
      mkResult('locale', 'en_US.UTF-8', 'fail'),
      mkBaseline('timezone', 'UTC', 'fail'),
      mkResult('timezone', 'Pacific/Auckland', 'pass'),
      mkResult('stack', 'stack-128', 'error'),
    ];
    const registry = [mkAxis('locale', true), mkAxis('timezone', true), mkAxis('libc', false)];
    const base = computeVerdict(results, registry);
    const permutations = [
      [...results].reverse(),
      [results[3]!, results[0]!, results[4]!, results[2]!, results[1]!],
      [results[2]!, results[1]!, results[3]!, results[4]!, results[0]!],
    ];
    for (const perm of permutations) {
      const v = computeVerdict(perm, registry);
      expect(v.kind).toBe(base.kind);
      expect(v.attributedAxes).toEqual(base.attributedAxes);
      expect(v.statement).toBe(base.statement);
    }
  });
});

describe('fidelity labelling (rule 5: simulated must be labelled wherever cited)', () => {
  const simulated = mkAxis('stack', true, { fidelity: 'simulated' });

  it('[HOLDS] env_attributed to a simulated axis is labelled simulated', () => {
    const v = computeVerdict(
      [mkBaseline('stack', 'stack-8192', 'pass'), mkResult('stack', 'stack-128', 'fail')],
      [simulated],
    );
    expect(v.kind).toBe('env_attributed');
    expect(v.statement).toMatch(/simulated/i);
  });

  it('[HOLDS] a native-only attribution is not falsely labelled simulated', () => {
    const v = computeVerdict(
      [mkBaseline('locale', 'C', 'pass'), mkResult('locale', 'en_US.UTF-8', 'fail')],
      [mkAxis('locale', true)],
    );
    expect(v.statement).not.toMatch(/simulated/i);
  });

  it('[BUG-A1-09] likely_real built entirely from simulated evidence is not labelled simulated', () => {
    // Minimal input: both completed runs come from the simulated `stack` axis
    // (ulimit -s approximating musl). Every piece of evidence behind this claim is
    // an approximation, and the hero sentence is:
    //   'Likely real: every completed run failed; environment does not explain the
    //    failure.'
    // simulatedNote() is only wired into the env_attributed branch.
    const v = computeVerdict(
      [mkBaseline('stack', 'stack-8192', 'fail'), mkResult('stack', 'stack-128', 'fail')],
      [simulated, mkAxis('libc', false)],
    );
    expect(v.kind).toBe('likely_real');
    expect(
      v.statement,
      `every completed run came from a simulated axis, uncited: "${v.statement}"`,
    ).toMatch(/simulated/i);
  });

  it('[BUG-A1-08] an axis absent from the registry is attributed with fidelity assumed native', () => {
    // Minimal input: results reference `stack`, registry does not contain it (easy
    // to hit — the server hands computeVerdict the *selected* axes, not the whole
    // registry). simulatedNote() does registry.find(...)?.fidelity, so an unknown
    // axis silently defaults to native and the simulated caveat vanishes.
    // Output: 'Environment-attributed: fails under stack=stack-128, passes under
    //          stack=stack-8192.'  (no simulated label, no unknown-axis caveat)
    const v = computeVerdict(
      [mkBaseline('stack', 'stack-8192', 'pass'), mkResult('stack', 'stack-128', 'fail')],
      [mkAxis('locale', true)],
    );
    expect(v.attributedAxes).toEqual(['stack']);
    const known = new Set(['locale']);
    for (const id of v.attributedAxes) {
      expect(
        known.has(id) || /unknown|unregistered|unverified/i.test(v.statement),
        `attributed to "${id}" which is not in the registry, with no caveat about unknown fidelity: "${v.statement}"`,
      ).toBe(true);
    }
  });

  it('[BUG-A1-08b] a duplicate axis id lets a native entry shadow a simulated one', () => {
    // Minimal input: registry contains two entries with id 'stack', native first.
    // validateRegistry does not reject duplicate ids, and registry.find() returns
    // the first, so the simulated fidelity of the real axis is never seen.
    const v = computeVerdict(
      [mkBaseline('stack', 'stack-8192', 'pass'), mkResult('stack', 'stack-128', 'fail')],
      [mkAxis('stack', true, { fidelity: 'native' }), mkAxis('stack', true, { fidelity: 'simulated' })],
    );
    expect(
      v.statement,
      `a registry entry for the attributed axis is simulated, but the label was dropped: "${v.statement}"`,
    ).toMatch(/simulated/i);
  });
});

describe('degenerate registries', () => {
  it('[HOLDS] empty registry does not crash and reports no blindspots', () => {
    const v = computeVerdict([mkBaseline('locale', 'C', 'fail')], []);
    expect(v.untestedAxes).toEqual([]);
  });

  it('[BUG-A1-06c] an empty registry produces a positive verdict with zero declared blindspots', () => {
    // Minimal input: one failing run, registry []. Output: kind=likely_real,
    // untestedAxes=[]. The report therefore asserts a proven bug and, in the same
    // breath, that nothing was left untested — from a registry that declares
    // nothing. AGENTS.md: "The axes we declare but do not run are the product's
    // real output." A positive verdict with an empty blindspot list is the vacuous
    // claim of bug 2 relocated to the registry argument.
    const v = computeVerdict([mkBaseline('locale', 'C', 'fail')], []);
    expect(
      v.kind === 'not_proven' || v.untestedAxes.length > 0,
      `positive verdict "${v.kind}" with zero untested axes from an empty registry: "${v.statement}"`,
    ).toBe(true);
  });

  it('[BUG-A1-20b] an axis with zero variants counts as exercised coverage', () => {
    // An axis with variants: [] can only ever produce a baseline run, so it can
    // never localize anything, yet it is not reported as a blindspot.
    const emptyAxis = mkAxis('cpu_count', true, { variants: [] });
    const v = computeVerdict(
      [mkBaseline('cpu_count', 'cpu_count-base', 'fail')],
      [emptyAxis],
    );
    expect(
      v.untestedAxes.map((a) => a.id),
      'an axis with no variants cannot be varied and must be declared a blindspot',
    ).toContain('cpu_count');
  });
});
