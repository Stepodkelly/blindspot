# A1 correctness adversary — findings

Target: `packages/envlab/src/{verdict,axes,runner}.ts` against the honesty rules
in `packages/contract/src/index.ts` and the working agreement in `AGENTS.md`.

```
npx vitest run packages/envlab/test --reporter=verbose
```

Status: **204 passing, 5 failing, all 5 failing tests tagged `[BUG-A1-nn]`.**
Every failing test is a landed honesty violation. No `[HOLDS]` or `[NOTE-]` test
fails. Test naming:

- `[HOLDS]` — attacked, could not break. Regression lock, keep.
- `[BUG-A1-nn]` — landed violation. Red on purpose. Fix the source, not the test.
- `[NOTE-A1-nn]` — recorded exposure or trade-off, asserted at current behaviour.

Pass 1 landed 32 violations, all since fixed; their tests are retained as locks
and summarised in Part 3. Pass 2 (after the fourth verdict kind landed) is Part 2.
I write tests only; nothing in `src/` was modified.

---

## Part 1 — The taxonomy gap

This is the most interesting thing the adversarial pass produced, and it was not
a bug in the implementation. It was a bug in the contract.

**How it surfaced.** Three pass-1 findings looked like three separate defects:

| Finding | Input |
| --- | --- |
| BUG-A1-04 | a single failing run |
| BUG-A1-02 | baseline errored, one variant failed |
| BUG-A1-03 | one failing run plus nine harness errors |
| BUG-A1-01 | one configuration that both passed and failed |

All four returned `likely_real` with the sentence *"every completed run failed;
environment does not explain the failure."* I filed them as four statement-honesty
bugs, because the statement was the visibly false part.

**Why the first fix could not work.** The fixes made the statements honest —
*"too few configurations to compare environments"* — and that made the real
problem legible: the statement now said no comparison happened while the `kind`
still said `likely_real`, which asserts that the environment does not explain the
failure. That is a comparative claim. The statement and the kind contradicted
each other, and the kind is what machines consume: `Verdict.kind` is what drives
the hero card and what `PostFindingInput` carries to a GitHub comment.

**Why it was unfixable within three kinds.** For an input with an observed
failure and no comparison, every available kind was a lie:

- `not_proven` — denies observed evidence. Forbidden by rule 5, and rule 5 calls
  under-reporting a real reproduction "the worst error this product can make".
- `likely_real` — asserts the environment is not responsible, on evidence where
  nothing was compared.
- `env_attributed` — names a cause that nothing identified.

The three-kind taxonomy assumed a matrix that actually ran. Every kind encoded a
*conclusion about the environment's role*, and there was no way to say "it failed
and we could not test enough environments to say why" — which is the single most
common honest outcome for a real harness, because baselines error first (missing
locale, no compiler, no network) and the surviving variant carries the whole claim.

**Resolution.** A fourth kind, `reproduced_unattributed`, plus rule 7: *a
comparative verdict requires a comparison — neither `likely_real` nor
`env_attributed` may be returned unless at least two distinct variants actually
completed.* Rule 7 is the load-bearing half. The kind alone would have been a
place to file these inputs; the rule is what forbids the comparative kinds from
claiming them.

**The generalisable lesson.** Every one of these inputs is the `[].every(...)`
bug wearing a different mask. Hand-found bug 2 was n=0 satisfying a universal
claim. BUG-A1-04 is n=1: `[x].every(fail)` is just as vacuous as `[].every(fail)`
when the claim being made is comparative, and the length guard added for bug 2
stops at zero. BUG-A1-01 is n=2 with a multiplicity of 1 — two runs that are the
same configuration. The pattern is that a guard counting *runs* cannot defend a
claim about *configurations*, and the fix each time is to count the thing the
claim is actually about. Rule 7 finally states that in the contract rather than
leaving it to be rediscovered per branch.

Coverage of the resolution lives in `verdict.rule7.test.ts`, including an
exhaustive sweep over every multiset of up to three runs across three
configurations and three outcomes (219 matrices) checked against rules 1–7 at once.

---

## Part 2 — Open findings (pass 2, against the fourth kind)

### BUG-A1-27 / 27b / 27c — rule 7 counts variant ids, not configurations

`verdict.rule7.test.ts` · under-claiming · **medium**

```ts
function hasComparison(completed: RunResult[]): boolean {
  return completed.length >= 2 && distinctVariantIds(completed).length >= 2;
}
```

`distinctVariantIds` is `new Set(runs.map(r => r.variantId))`. A variant id is
only required to be unique *within* its axis (contract: "Unique within its
axis"), so two axes may legitimately share one. Minimal input — two axis
baselines that both failed:

```ts
[ mkBaseline('axis-a', 'default', 'fail'),
  mkBaseline('axis-b', 'default', 'fail') ]
```

These are two genuinely different environments: each axis baseline sets only its
own variables, so this is a real comparison of two configurations, both failing.
Output:

```
kind:      reproduced_unattributed
statement: "Reproduced, unattributed: a failure was observed but only 2
            completed run(s) across 1 variant(s) (0 harness errors);
            too few configurations to compare environments."
```

Two problems. The verdict under-claims, discarding a `likely_real` the matrix
paid to produce — and under-claiming is its own dishonesty, the failure mode rule
5 exists to prevent. And **BUG-A1-27c**: the sentence states a false fact. The run
count is right, the variant count is wrong, and it tells the reader the matrix did
less than it did. **BUG-A1-27b** is the same defect via empty-string ids on two
axes.

The key must be the `(axisId, variantId)` pair, as `flakyConfigs` already does.
Note the error direction is one-way — pair-count ≥ id-count always — so this can
only ever under-claim, never manufacture a comparison. That is why it is ranked
medium rather than critical, and it is latent for the shipped registry, whose
baseline ids are currently all distinct.

### BUG-A1-28 — a nondeterministic configuration is silently dropped from an attribution

`verdict.rule7.test.ts` · **medium**

The A1-01 fix correctly excludes flaky configurations from attribution
(`disagreeingAxes` drops any variant that both passed and failed). The exclusion
is silent. Minimal input:

```ts
[ mkResult('axis-a', 'v1', 'fail'),
  mkResult('axis-a', 'v1', 'pass'),   // same configuration, contradictory
  mkBaseline('axis-b', 'v1', 'pass'),
  mkResult('axis-b', 'v2', 'fail') ]
```

Output: `kind: env_attributed`, `attributedAxes: ['axis-b']`, statement
`"Environment-attributed: fails under axis-b=v2, passes under axis-b=v1."`

The attribution is right. But a reader told "one variable flips the result" is
entitled to know that, in the same matrix, another variable flipped the result
*without being changed at all*. Nondeterminism anywhere bears on the reliability
of every run in the matrix, and this is the one presentation where it vanishes
entirely: `flaky` is computed, used to suppress the axis, and then never
mentioned. The other three positive branches all disclose their weaknesses
(harness error counts, simulated fidelity, too-few-configurations); this one does
not.

### BUG-A1-30 — the statement is not invariant under result reordering

`verdict.rule7.test.ts` · **medium-low**

Found by the exhaustive sweep, not by hand. The baseline-disagreement branch
lists baseline runs in input order:

```ts
const baselineRuns = completed.filter((r) => r.isBaseline);   // unsorted
const parts = baselineRuns.map((r) => `${r.axisId}=${r.variantId} ${r.outcome}ed`);
```

Input `axis-a/v1:pass + axis-a/v2:pass + axis-b/v1:fail` and its reverse produce
the same kind but different sentences:

```
"...baseline runs disagree (axis-a=v1 passed; axis-b=v1 failed); ..."
"...baseline runs disagree (axis-b=v1 failed; axis-a=v1 passed); ..."
```

`computeVerdict` is documented pure, and a pure function of a *set* of results
must not depend on arrival order. Every other branch sorts — `attributedAxes`,
`flakyConfigs`, both halves of `axisDirectionClause` — and the pass-1
implementation was fully order-invariant, so this is a regression introduced with
the new branch. It matters concretely now that `runMatrix` runs variants
concurrently: the statement is what gets posted to a GitHub issue, and two
reports of the same matrix should diff as identical. `kind` and `attributedAxes`
are order-invariant and locked by their own tests.

### NOTE-A1-29 — an empty variant id is cited as an unnamed configuration

An axis with an empty variant id renders `"Environment-attributed: fails under
axis-a=, passes under axis-a=x."` — the sentence names a configuration with
nothing after the `=`. Empty ids indicate a malformed matrix; either reject them
at registry load or render them as `(unnamed)`.

---

## Part 3 — Pass-1 findings, all resolved

Kept as regression locks. Ranked as originally filed; each is now green.

**Critical — positive claims that had not been earned.** All four are the
taxonomy gap of Part 1 and are now `reproduced_unattributed`.

- **BUG-A1-01** — flaky reruns of one configuration laundered into
  `env_attributed`. `disagreeingAxes` grouped by `axisId` and asked only whether
  both a pass and a fail existed, never that they came from *different*
  configurations. Two results, nothing else:
  `[locale/en_US.UTF-8 fail, locale/en_US.UTF-8 pass]` produced
  `"Environment-attributed: fails under locale=en_US.UTF-8, passes under
  locale=en_US.UTF-8."` — a named environmental cause, and a hero sentence naming
  one configuration as both failing and passing, from a matrix in which nothing
  was varied. A nondeterministic repro is the one thing this product must refuse
  to call a reproduction, and the output was indistinguishable from a genuine
  locale flip. `01b` states the missing precondition (≥2 distinct completed
  variants per attributed axis); `01c` is the same defect via two contradictory
  `isBaseline` runs, which is what a retry loop produces.
- **BUG-A1-04** — a single failing run → `likely_real`.
- **BUG-A1-02** — baseline errored, one variant failed → `likely_real`.
- **BUG-A1-03** — one fail plus nine errors → `likely_real`, with the errors
  undisclosed.

**High.**

- **BUG-A1-06 / 06b / 06c** — `untestedAxes` was `registry.filter(a =>
  !a.exercised)`, a flag rather than evidence, so an axis marked exercised that
  produced zero runs, or whose every run errored, was reported as tested. Now
  derived from completed runs (`untestedFromEvidence`).
- **BUG-A1-07 / 07b / 07c** — `validateRegistry` counted dimensions, not
  variables: a variant could change `LC_ALL` *and* `TZ` and pass, because whole
  `env` objects compared as one dimension. This is the check that makes every
  `env_attributed` verdict deductive.
- **BUG-A1-25** — `ulimitPrefix` emitted `ulimit -s N; "<script>"` with no `||`,
  so a refused limit printed `cannot modify limit` and bash carried on: the repro
  ran in the baseline environment while being recorded as the variant with a
  normal `pass`. `ulimit -v` is not settable on macOS at all.
- **BUG-A1-09 / 08 / 08b** — the simulated-fidelity label was droppable three
  ways: `likely_real` built entirely from `stack` evidence; an `axisId` absent
  from the registry (`find(...)?.fidelity` → `undefined`, silently native); and a
  duplicate axis id letting a native entry shadow a simulated one.
- **BUG-A1-05** — `"every exercised environment passed"` emitted while a run
  errored.

**Medium.**

- **BUG-A1-23 / 23b** — two runs of an identical crash produced different
  signatures, because a resident shell prints `/bin/bash: line 1: 34607
  Segmentation fault: 11` and the bare pid was not normalized. The signature could
  not recognise one environment failing the same way twice.
- **BUG-A1-12 / 12b / 12c** — greedy `\S+` in the path rule swallowed
  `:LINE:COL` and the basename, so `/tmp/a.c:3:5` and `/tmp/a.c:99:5` collided, as
  did two different missing `.so` files.
- **BUG-A1-24** — `mkdtempSync` sat outside the error-result try/catch, so an
  unwritable `TMPDIR` aborted the whole matrix with a stack trace instead of
  `error` outcomes.
- **BUG-A1-11** — `assertNoSafe` inspected the statement after variant ids were
  interpolated, so a sandbox axis with variants `safe`/`unsafe` made the pure
  function throw and destroyed a real finding. Now checks fixed prose only.
- **BUG-A1-19** — one verdict both attributed to an axis and reported it
  untested.
- **BUG-A1-10** — baselines that disagreed still produced `"environment does not
  localize the cause."`
- **BUG-A1-13b** — `/app`, `/github/workspace`, `/workspace`, `/builds`,
  `/root`, `/data` survived path normalization, so fingerprints depended on the
  checkout location.

**Low — registry validation holes**, each a vacuous check of the bug-2 shape:
**BUG-A1-20 / 20b** (an axis with `variants: []` and `exercised: true` — `for
(const v of [])` never runs), **BUG-A1-21** (duplicate axis ids, with every
lookup being `find` and first-match-wins), **BUG-A1-22** (a variant id equal to
the baseline id, rendering as `fails under x=dup, passes under x=dup`).

**Also fixed during pass 1, by B1 in parallel:** signal classification. In the
revision I first audited, `if (signal)` routed every signal death to
`errorResult`, so a genuine `SIGSEGV` — the flagship `stack-depth` crash — was
deleted from the evidence set. `PROGRAM_FAULT_SIGNALS` fixes it; three tests pin
it, and they matter because which code path runs depends on an accident of bash's
implicit-exec optimisation (a `ulimit` prefix keeps bash resident, so the same
crash arrives as exit 139 instead of a signal).

---

## Notes and recorded exposures

- **NOTE-A1-17 — `computeVerdict` is pure, but its module is not.**
  `verdict.ts` imports `axes.ts`, whose top-level
  `export const registry = buildRegistry()` shells out to up to eight
  `python3 -c` probes via `execFileSync` (5s timeout each), calls `existsSync`,
  and reads `process.env.BRIGHTDATA_PROXY_URL`. Importing the "no I/O, no clock"
  module spawns subprocesses, the blindspot list is host-dependent and not
  reproducible across machines, and a slow `python3` on `PATH` stalls import for
  up to 40s. Consider a lazily built registry.
- **NOTE-A1-13 — bare dates are not normalized.** Only timestamps with a time
  component are stripped, so a failure whose text carries a date re-fingerprints
  at midnight. Normalizing bare dates would instead collide the
  `timezone-boundary` repro, whose entire evidence is a calendar date. Either
  way it should be a deliberate, documented decision.
- **NOTE-A1-14 — the duration rule erases counts.** `\d+\s*(ms|s|sec|seconds|
  minutes|m)` is broad enough to erase quantities that are the substance of a
  failure (`replayed 3 s` == `replayed 4 s`).
- **NOTE-A1-16 — a timeout discards output collected before the kill.**
  `errorResult` hardcodes `stdout: ''`, removing the only diagnostic available
  for a hanging repro.
- **NOTE-A1-15d** — `PROGRAM_FAULT_SIGNALS` is correct as far as it goes; note
  that a `SIGKILL` from an OOM killer under the memory axis is a program-level
  event that lands in the harness-error branch.
- **Concurrency risk (no test).** `runMatrix` runs 4 variants at once sharing a
  timeout budget, so a timeout — classified `error` — is partly a function of the
  harness's own load. Under load, coverage silently shrinks. `[HOLDS] concurrency
  does not change the order or content of results` locks result ordering.

---

## Attacked and NOT broken (this is evidence too)

### Rule 7, exhaustively

Rule 7 **holds in the over-claiming direction**, which is the direction that
matters. Across all 219 generated matrices, no input reached `likely_real` or
`env_attributed` without at least two completed runs *and* at least two distinct
completed configurations. Both conjuncts are load-bearing and both are locked
separately, because each defends against a different attack: eleven targeted
inputs include five failing runs of one configuration (defeats a
`completed.length >= 2` guard alone), three runs of one configuration with mixed
outcomes, one completed run beside nine harness errors, an errored baseline with
one failing variant, and contradictory reruns of a single config on an
unregistered axis. All returned `reproduced_unattributed` with an empty
`attributedAxes`.

Rule 7 **is violated in the under-claiming direction** by BUG-A1-27: the count
is over variant ids rather than configurations, so a real comparison between two
axes with colliding ids is discarded.

### The fourth kind

- Requires an observed failure — no pass-only or error-only input reaches it.
- Never carries `attributedAxes`.
- Never makes a comparative claim: no `reproduced_unattributed` statement in the
  sweep contains "environment does not explain/localize", and none claims "every
  completed run failed".
- Always explains itself — every one of the eleven targeted inputs produces a
  statement giving the reader a reason for the non-attribution.
- Still reports the blindspot list (rule 3) and still labels simulated fidelity
  (rule 5) when its sole evidence is a simulated axis.
- `likely_real` remains gated on `passes.length === 0` as well as the rule 7
  count, so cross-axis divergence (`axis-a/v1:pass + axis-b/v1:fail`) — which
  satisfies rule 7's arithmetic — is routed to `reproduced_unattributed` rather
  than asserting that the environment does not explain a failure that one
  environment did not reproduce. This is the second place the fourth kind earns
  its existence.

### Rules 1–6

- **Rule 5** — no input reaches `not_proven` with a `fail` present, verified
  exhaustively and across seven hand-built shapes including the hand-found bug 1
  (inverse-direction attribution), a fail buried among errors, a fail buried
  among passes, and a fail with no baseline run at all.
- **Rule 1** — no positive verdict without an `outcome === 'fail'`, exhaustively.
  All-pass, all-error, pass+error and empty all give `not_proven`.
- **Rule 2** — no statement in the sweep or in eight hand-built shapes contains
  `safe` in any casing, nor "no bug" or "not affected". The pass-1 weakness
  (the guard throwing on an interpolated variant id) is fixed.
- **Rule 3** — the unexercised axis appears in `untestedAxes` for all 219
  matrices, including alongside every positive verdict.
- **Rule 4** — a matrix of nothing but harness errors is never positive,
  exhaustively.
- **Rule 6, n=0** — hand-found bug 2 stays fixed: `[]` with a populated
  registry, and `[]` with an empty registry, both give `not_proven` with a
  statement saying nothing was executed.
- **Attribution integrity** — every attributed axis, in every one of the 219
  matrices, really has two distinct completed configurations within that axis,
  one stably failing and one stably passing, with no flaky configuration
  supporting the claim.
- **Purity** — no clock read (verified with `Date.now` and the `Date`
  constructor stubbed to throw), no mutation of frozen inputs, deterministic on
  repeat, and `kind`/`attributedAxes` invariant under reordering. Only the
  statement is order-dependent (BUG-A1-30). Mutating the returned `evidence`
  cannot corrupt the caller's array.
- **Runner outcome mapping** — exit 0/1/2/126/127/139/255 and 99 all classify
  correctly; nothing non-zero was promoted to `pass`; exit 99 is `error` even
  when silent and carries a readable reason. Missing `run.sh`, non-executable
  `run.sh`, a missing corpus dir, a timeout, and a proxy variant with no
  `BRIGHTDATA_PROXY_URL` are all `error`, never `fail`. Host `LC_ALL` and `TZ`
  do not leak into a run that did not declare them. An applicable `ulimit` is
  really applied to the child.
- **Signature stability for the noise it targets** — pids in `pid=N` and
  `process N` form, hex addresses, macOS temp paths, home-relative checkout
  paths, ms/s durations, ISO timestamps, whitespace, blank-line padding and
  trailing newlines are all normalized away; genuinely different assertion
  values, failure kinds, dates and countries stay distinct; the exit code
  participates; a pass signature is not confusable with a failure signature.
