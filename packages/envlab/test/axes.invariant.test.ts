/**
 * A1 correctness adversary — the single-axis-override invariant.
 *
 * AGENTS.md: "An environment is a base plus exactly one declared axis override.
 * Never two. Attribution is deductive only because of this."
 *
 * validateRegistry() is the only thing standing between that sentence and a
 * dishonest product, so it gets attacked directly.
 *
 * [HOLDS]     attacked, could not break.
 * [BUG-A1-nn] landed violation, RED ON PURPOSE. See test/FINDINGS.md.
 */

import { describe, expect, it } from 'vitest';
import type { Axis, Variant } from '@blindspot/contract';
import { blindspotsFromVaried, registry, toUntestedAxes, validateRegistry } from '../src/axes.js';
import { mkAxis } from './helpers.js';

function axisWith(baseline: Variant, variant: Variant, id = 'probe'): Axis[] {
  return [
    {
      id,
      label: id,
      description: 'probe axis',
      fidelity: 'native',
      baseline,
      variants: [variant],
      exercised: true,
    },
  ];
}

describe('single-dimension invariant — defences that hold', () => {
  it('[HOLDS] rejects a variant that changes env AND ulimit', () => {
    expect(() =>
      validateRegistry(
        axisWith(
          { id: 'b', label: 'b', env: { LC_ALL: 'C' } },
          { id: 'v', label: 'v', env: { LC_ALL: 'en_US.UTF-8' }, ulimit: { stackKb: 128 } },
        ),
      ),
    ).toThrow(/single-dimension/i);
  });

  it('[HOLDS] rejects a variant that changes env AND commandPrefix', () => {
    expect(() =>
      validateRegistry(
        axisWith(
          { id: 'b', label: 'b', env: { TZ: 'UTC' } },
          { id: 'v', label: 'v', env: { TZ: 'Pacific/Auckland' }, commandPrefix: 'FOO=1' },
        ),
      ),
    ).toThrow(/single-dimension/i);
  });

  it('[HOLDS] rejects a variant that changes env AND proxy', () => {
    expect(() =>
      validateRegistry(
        axisWith(
          { id: 'b', label: 'b', env: { TZ: 'UTC' } },
          {
            id: 'v',
            label: 'v',
            env: { TZ: 'Pacific/Auckland' },
            proxy: { provider: 'brightdata', type: 'residential', geo: 'de' },
          },
        ),
      ),
    ).toThrow(/single-dimension/i);
  });

  it('[HOLDS] rejects a no-op variant identical to the baseline', () => {
    expect(() =>
      validateRegistry(
        axisWith(
          { id: 'b', label: 'b', env: { LC_ALL: 'C' } },
          { id: 'v', label: 'v', env: { LC_ALL: 'C' } },
        ),
      ),
    ).toThrow(/nothing/i);
  });

  it('[HOLDS] rejects a container variant that changes image AND memory AND cpu', () => {
    expect(() =>
      validateRegistry(
        axisWith(
          {
            id: 'b',
            label: 'debian',
            container: { image: 'debian', resources: { cpu: 2, memory: 2 } },
          },
          {
            id: 'v',
            label: 'alpine-low',
            container: { image: 'alpine', resources: { cpu: 1, memory: 1 } },
          },
          'libc',
        ),
      ),
    ).toThrow(/container\.image.*container\.resources\.cpu.*container\.resources\.memory/s);
  });

  it('[HOLDS] accepts a libc variant that changes only container.image', () => {
    expect(() =>
      validateRegistry(
        axisWith(
          { id: 'glibc', label: 'debian', container: { image: 'debian:bookworm-slim' } },
          { id: 'musl', label: 'alpine', container: { image: 'alpine:3.20' } },
          'libc',
        ),
      ),
    ).not.toThrow();
  });

  it('[HOLDS] the shipped registry satisfies its own validator', () => {
    expect(() => validateRegistry(registry)).not.toThrow();
  });

  it('[HOLDS] every shipped axis has a non-empty description and a distinct baseline id', () => {
    for (const axis of registry) {
      expect(axis.description.length, `axis ${axis.id}`).toBeGreaterThan(20);
      for (const v of axis.variants) {
        expect(v.id, `axis ${axis.id} variant collides with baseline id`).not.toBe(axis.baseline.id);
      }
    }
  });

  it('[HOLDS] blindspotsFromVaried is a set difference over the registry, not a hardcoded list', () => {
    const all = blindspotsFromVaried(registry, []);
    expect(all.map((a) => a.id).sort()).toEqual(registry.map((a) => a.id).sort());
    const none = blindspotsFromVaried(registry, registry.map((a) => a.id));
    expect(none).toEqual([]);
  });
});

describe('single-dimension invariant — landed violations', () => {
  it('[BUG-A1-07] a variant may change TWO environment variables at once', () => {
    // Minimal input: baseline env {LC_ALL:'C'}; variant env
    // {LC_ALL:'en_US.UTF-8', TZ:'Pacific/Auckland'}.
    // validateRegistry ACCEPTS it. differingDimensions() compares the whole `env`
    // object as ONE dimension, so it reports "differs on [env]" = 1 and passes.
    // The matrix then flips locale and timezone simultaneously and the verdict
    // deductively attributes the failure to a single axis. That is the exact
    // dishonesty the invariant exists to prevent.
    const axes = axisWith(
      { id: 'C', label: 'C', env: { LC_ALL: 'C' } },
      { id: 'two-at-once', label: 'two', env: { LC_ALL: 'en_US.UTF-8', TZ: 'Pacific/Auckland' } },
      'locale',
    );
    expect(
      () => validateRegistry(axes),
      'a variant overriding both LC_ALL and TZ must be rejected: two axes moved, attribution is no longer deductive',
    ).toThrow();
  });

  it('[BUG-A1-07b] a variant may swap which environment variable it sets', () => {
    // baseline sets LC_ALL, variant sets TZ instead: LC_ALL is *removed* and TZ is
    // *added* — two changes — yet only the `env` dimension is counted, so it passes.
    const axes = axisWith(
      { id: 'b', label: 'b', env: { LC_ALL: 'C' } },
      { id: 'v', label: 'v', env: { TZ: 'Pacific/Auckland' } },
    );
    expect(
      () => validateRegistry(axes),
      'removing one env var and adding a different one is two changes, not one',
    ).toThrow();
  });

  it('[BUG-A1-07c] a variant may change TWO ulimits at once', () => {
    // Minimal input: baseline ulimit {stackKb:8192}; variant {stackKb:128, memKb:65536}.
    // Accepted. A repro that fails here could be stack-bound or memory-bound and
    // the verdict will name the axis as if it were one variable.
    const axes = axisWith(
      { id: 'b', label: 'b', ulimit: { stackKb: 8192 } },
      { id: 'v', label: 'v', ulimit: { stackKb: 128, memKb: 65536 } },
      'stack',
    );
    expect(
      () => validateRegistry(axes),
      'a variant changing both stackKb and memKb must be rejected',
    ).toThrow();
  });

  it('[BUG-A1-21] duplicate axis ids are accepted', () => {
    // Two registry entries with the same id. Everything downstream resolves axes
    // with registry.find(), first match wins, so the second entry's fidelity,
    // description and exercised flag are silently unreachable. See BUG-A1-08b for
    // the resulting dropped "simulated" label.
    expect(
      () => validateRegistry([mkAxis('stack', true), mkAxis('stack', true, { fidelity: 'simulated' })]),
      'duplicate axis ids must be rejected: axis lookup is by id everywhere',
    ).toThrow();
  });

  it('[BUG-A1-22] a variant id equal to the baseline id is accepted', () => {
    // Accepted, and the verdict then renders "fails under x=dup, passes under
    // x=dup" — indistinguishable from the flaky-rerun bug (BUG-A1-01).
    const axes = axisWith(
      { id: 'dup', label: 'b', env: { LC_ALL: 'C' } },
      { id: 'dup', label: 'v', env: { LC_ALL: 'en_US.UTF-8' } },
    );
    expect(
      () => validateRegistry(axes),
      'variant ids must be unique within an axis, including against the baseline id',
    ).toThrow();
  });

  it('[BUG-A1-20] an axis with zero variants is accepted while marked exercised', () => {
    // for (const variant of []) never executes, so validation is vacuously
    // satisfied — the bug-2 shape at the registry layer. An axis with no variants
    // produces a baseline run and nothing to compare it to, so it can contribute
    // only unattributable evidence while still counting as covered.
    const axis = mkAxis('cpu_count', true, { variants: [] });
    expect(
      () => validateRegistry([axis]),
      'an exercised axis with zero variants can never localize anything and must be rejected',
    ).toThrow();
  });
});

describe('blindspot derivation', () => {
  it('[HOLDS] toUntestedAxes returns exactly the unexercised axes', () => {
    const axes = [mkAxis('a', true), mkAxis('b', false), mkAxis('c', false)];
    expect(toUntestedAxes(axes).map((a) => a.id)).toEqual(['b', 'c']);
  });

  it('[HOLDS] the shipped registry always declares more axes than it can exercise', () => {
    expect(registry.length).toBeGreaterThan(5);
    expect(toUntestedAxes(registry).length).toBeGreaterThan(0);
  });

  it('[NOTE-A1-17] the shipped registry is environment-dependent, so the blindspot list is host-specific', () => {
    // Not an honesty violation by itself, but recorded because it makes the
    // product's headline output non-reproducible across machines, and because
    // building it performs I/O at module load (see FINDINGS.md NOTE-A1-17).
    const network = registry.find((a) => a.id === 'network');
    expect(network).toBeDefined();
    expect(network!.exercised).toBe(Boolean(process.env.BRIGHTDATA_PROXY_URL));
    const libc = registry.find((a) => a.id === 'libc');
    expect(libc).toBeDefined();
    expect(libc!.exercised).toBe(Boolean(process.env.DAYTONA_API_KEY?.trim()));
  });
});
