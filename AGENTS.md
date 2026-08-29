# Blindspot — working agreement

An agent that refuses to claim a bug is reproduced until independent
environments disagree in a way that localizes the cause.

## The one idea

An environment is a **base plus exactly one declared axis override**. Never
two. Attribution is deductive only because of this: if the sole difference is
locale and only that run fails, locale caused it.

The axes we declare but do not run are the product's real output. The
blindspot list is computed as the set difference over the axis registry, never
hardcoded.

## File ownership

Parallel workstreams. Do not write outside your own paths.

| Owner | Paths |
| --- | --- |
| B1 envlab | `packages/envlab/src/**` |
| B2 intake | `packages/intake/**`, `.cursor/rules/**` |
| B3 ui | `packages/ui/**` |
| B4 corpus | `corpus/**` |
| A1 correctness adversary | `packages/envlab/test/**` |
| A2 demo adversary | `test/e2e/**` |

`packages/contract/src/index.ts` is frozen. If you believe it must change,
stop and raise it rather than editing, because three other packages are
compiling against it right now.

Adversaries write tests only. Builders write source only.

## Honesty rules

These are product requirements, not style preferences. They are asserted in
tests.

1. Never report reproduction without at least one observed failure.
2. Never claim safety. `not_proven` is the strongest negative available.
3. Always report untested axes, including alongside a positive verdict.
4. A harness error is not a program failure. Do not conflate them.
5. A simulated variant must be labelled simulated wherever it is cited.
