# A1 correctness adversary — findings

Target: `packages/envlab/src/{verdict,axes,runner}.ts` against the six honesty
rules in `packages/contract/src/index.ts` and the working agreement in
`AGENTS.md`.

```
npx vitest run packages/envlab/test --reporter=verbose
```

At time of writing: **135 passing, 32 failing, all 32 failing tests tagged
`[BUG-A1-nn]`.** Every failing test is a deliberately landed honesty violation.
No `[HOLDS]` or `[NOTE-]` test fails. Tests are named:

- `[HOLDS]` — I attacked this and could not break it. Regression lock, keep.
- `[BUG-A1-nn]` — landed violation. Red on purpose. Fix the source, not the test.
- `[NOTE-A1-nn]` — recorded exposure or trade-off, asserted at current behaviour.

I write tests only. Nothing in `src/` was modified.

---

## Critical — the system emits a positive claim it has not earned

### BUG-A1-01 — flaky reruns of one configuration are laundered into `env_attributed`

`verdict.honesty.test.ts` · rule 6, rule 1 in spirit

`disagreeingAxes()` groups by `axisId` alone and asks only whether both a pass
and a fail exist. It never checks that they came from *different* configurations.

Minimal input (two results, nothing else):

```ts
[ mkResult('locale', 'en_US.UTF-8', 'fail'),
  mkResult('locale', 'en_US.UTF-8', 'pass') ]
```

Output:

```
kind:            env_attributed
attributedAxes:  ['locale']
statement:       "Environment-attributed: fails under locale=en_US.UTF-8,
                  passes under locale=en_US.UTF-8."
```

Nothing was varied. This is one environment producing two different outcomes,
i.e. a nondeterministic repro — the single most important thing this product
must refuse to call a reproduction. Instead it names a cause, and the hero
sentence names the same configuration as both failing and passing. `BUG-A1-01c`
is the same defect via two contradictory `isBaseline: true` runs of one axis
(`fails under locale=C, passes under locale=C`), which is what a retry loop or a
flaky corpus entry produces in practice. `BUG-A1-01b` states the missing
precondition directly: every attributed axis needs ≥2 distinct completed
`variantId`s.

Note this makes flakiness *indistinguishable from evidence*: the verdict is the
same shape a genuine locale flip produces.

### BUG-A1-04 — one run, nothing varied, `likely_real` "environment does not explain the failure"

`verdict.honesty.test.ts` · rule 6

Minimal input: `[ mkBaseline('locale', 'C', 'fail') ]`

Output: `kind: likely_real`, statement `"Likely real: every completed run
failed; environment does not explain the failure."`

The length guard added after hand-found bug 2 stops at zero. But `[x].every(fail)`
is vacuous in the same way `[].every(fail)` is: a *comparative* claim needs a
comparison, and n=1 affords none. Zero environments were varied, so "environment
does not explain the failure" is an assertion about evidence that does not exist.
This is bug 2 shifted by one element, and it is reachable whenever every variant
of a single-axis matrix errors except one.

### BUG-A1-02 — `likely_real` when the baseline never ran

`verdict.honesty.test.ts` · rules 4 and 6

Minimal input (two results):

```ts
[ mkBaseline('locale', 'C', 'error', { stderr: 'locale C unavailable' }),
  mkResult('locale', 'en_US.UTF-8', 'fail') ]
```

Output: `kind: likely_real`, statement `"...environment does not explain the
failure."`

Exactly one run completed and it was not a baseline. The harness failed to
establish a control, and the verdict responds by ruling out the environment.
This is the error-only-on-baseline case, and it is the *likely* shape in
practice: baselines error first (missing locale, no compiler, no network) and the
remaining variant carries the whole claim.

### BUG-A1-03 — `likely_real` from 1 completed run and 9 harness errors, with no disclosure

`verdict.honesty.test.ts` · rule 4

Minimal input: one `fail` plus nine `error` results.

Output: `kind: likely_real`, statement `"Likely real: every completed run failed;
environment does not explain the failure."`

The word "completed" is doing enormous silent work. 90% of the matrix could not
run and the sentence a user reads mentions neither the count nor the fact. A
`Verdict` has no field carrying an error tally, so unless the statement says it,
the information is only recoverable by walking `evidence` — and `PostFindingInput`
ships the verdict to a GitHub comment. Rule 4 says a harness error is not
evidence of a bug; here a harness that mostly could not run produces a confident
bug report.

---

## High — the blindspot list, the invariant, and the fidelity label

### BUG-A1-06 — `untestedAxes` is computed from a flag, not from evidence

`verdict.honesty.test.ts`, `verdict.edge.test.ts` · rule 3

`toUntestedAxes()` is `registry.filter(a => !a.exercised)`. An axis marked
`exercised: true` that produced **zero runs** is therefore reported as tested.

Minimal input: registry `[locale(exercised), network(exercised)]`, results only
for `locale`. Output: `untestedAxes: []`. The report says nothing was left
untested while `network` was never executed.

`BUG-A1-06b` is the sharper form: an axis whose every run was an `error` (locale
unavailable, no compiler, exit 99) is likewise absent from the blindspot list —
nothing was learned about it, and the report claims coverage. `BUG-A1-06c`: an
**empty registry** yields `likely_real` with `untestedAxes: []`, i.e. a proven
bug plus a claim of total coverage, from a registry that declares nothing.

AGENTS.md: "The axes we declare but do not run are the product's real output."
That output is currently derived from an intention flag rather than from what
happened, so it silently over-claims coverage exactly when the harness degrades.
Suggested shape: untested = registry axes with no completed (`pass|fail`) run,
unioned with `!exercised`.

### BUG-A1-07 — `validateRegistry` counts dimensions, not variables

`axes.invariant.test.ts` · AGENTS.md "base plus exactly one declared axis override. Never two."

`differingDimensions()` compares whole `env` and `ulimit` objects and reports at
most one hit per *category*. So a variant may change any number of variables
inside one category and still pass validation.

Accepted today (all three should throw):

```ts
baseline env { LC_ALL: 'C' }
variant  env { LC_ALL: 'en_US.UTF-8', TZ: 'Pacific/Auckland' }   // BUG-A1-07

baseline env { LC_ALL: 'C' }
variant  env { TZ: 'Pacific/Auckland' }   // BUG-A1-07b: LC_ALL removed AND TZ added

baseline ulimit { stackKb: 8192 }
variant  ulimit { stackKb: 128, memKb: 65536 }   // BUG-A1-07c
```

The shipped registry is currently clean (`[HOLDS] the shipped registry satisfies
its own validator`), so this is latent rather than live — but it is the deepest
finding here, because it is the check that makes *every* `env_attributed` verdict
deductive. Two axes move, one axis gets named, and the error is undetectable
downstream. The comparison needs to be per-key: symmetric difference over
`env` keys plus per-field diff over `Ulimits`, requiring exactly one changed
variable in total.

### BUG-A1-25 — a `ulimit` the host refuses is ignored, and the run still counts as a variant

`runner.classification.test.ts` · rule 4

`ulimitPrefix()` emits `ulimit -s N; ulimit -v N; "<script>"` with no `||`.
`bash` prints `cannot modify limit` to stderr and carries straight on, so the
repro executes in the **baseline** environment while being recorded as the
variant, with a normal `pass`/`fail`.

Observed on this host:

```
variant ulimit { nofile: 10_000_000, stackKb: 999_999_999 }
stderr:  "/bin/bash: line 0: ulimit: stack size: cannot modify limit: Operation not permitted"
outcome: pass          <-- recorded as a successful exercise of the axis
```

`ulimit -v` is not settable at all on macOS (`Invalid argument`), which is the
declared `memory` axis. The failure mode that matters for the demo: if
`ulimit -s 128` is refused, the stack variant runs at the host default, passes,
and the matrix reports that it exercised the simulated stack axis and found
nothing. A declared override that did not apply must be `error` — the run
produced no information about that axis. `[HOLDS] an applicable ulimit really is
applied` pins the working case (`ulimit -s 512` → child reports 512).

### BUG-A1-09 / BUG-A1-08 / BUG-A1-08b — the simulated label is droppable

`verdict.edge.test.ts` · rule 5, "a simulated variant must be labelled simulated wherever it is cited"

`simulatedNote()` is wired into the `env_attributed` branch only, and resolves
fidelity with `registry.find(a => a.id === id)?.fidelity`. Three ways to lose the
label:

1. **BUG-A1-09** — `likely_real` whose every completed run comes from the
   simulated `stack` axis. Input: two `stack` fails, registry `[stack(simulated)]`.
   Output: `"Likely real: every completed run failed; environment does not
   explain the failure."` Every byte of evidence behind that claim is
   `ulimit -s 128` approximating musl, and the sentence does not say so.
2. **BUG-A1-08** — results reference an `axisId` absent from the registry. The
   optional chain yields `undefined`, which is silently treated as native.
   Input: `stack` evidence with registry `[locale]`. Output:
   `"Environment-attributed: fails under stack=stack-128, passes under
   stack=stack-8192."` — attributed to an axis the verdict knows nothing about,
   with no caveat. Easy to hit: hand `computeVerdict` the *selected* axes rather
   than the whole registry and every attribution loses its fidelity caveat.
3. **BUG-A1-08b** — duplicate axis ids (see BUG-A1-21). `find()` returns the
   first, so a native entry shadows the simulated one and the label vanishes.

### BUG-A1-05 — "every exercised environment passed" is emitted while a run errored

`verdict.honesty.test.ts` · rule 4

Minimal input: `[ locale/C pass, locale/en_US.UTF-8 error ]`

Output: `"Not proven: every exercised environment passed; absence of failure is
not evidence of correctness."`

The second environment did not pass; it never ran. This is rule 4 conflation
running the other way — errors folded into a coverage claim. The disclaimer at
the end makes the sentence feel honest while the first clause is false, and it is
the sentence a user will quote.

---

## Medium

### BUG-A1-23 — the signature cannot recognise the same crash twice

`runner.classification.test.ts`, `runner.signature.test.ts`

Two runs of one fixture, same variant, same crash, different fingerprints
(`31594a1e30df3630` vs `86970e57dca8b538`). Cause: when a shell stays resident
(any variant carrying a `ulimit`, i.e. the whole stack axis) bash prints

```
/bin/bash: line 1: 34607 Segmentation fault: 11  "<path>"
```

`normalizeSignature` strips `pid=N` and `process N` but not a bare pid in this
position, so the fingerprint changes every execution. Since the signature exists
solely to decide whether two environments failed the *same* way, and it cannot
recognise one environment failing the same way twice, any same-signature logic
built on it is unreliable. `BUG-A1-23b` shows the same hole for
`python3[4821]: ...`, `worker 4821 exited`, `Killed: 9 (child 4821)`.

### BUG-A1-12 — greedy `\S+` makes distinct failures collide

`runner.signature.test.ts`

The path rule is `/\/(?:Users|home|tmp|var|private|opt|usr)\/\S+/`. `\S+` runs to
the next whitespace, swallowing the `:LINE:COL` suffix, the basename, and any
trailing quote or paren. Confirmed collisions:

```
/tmp/a.c:3:5: error: X      ==  /tmp/a.c:99:5: error: X          (BUG-A1-12)
at h (/Users/x/a.js:10:5)   ==  at h (/Users/x/a.js:412:9)       (BUG-A1-12b)
cannot open /usr/lib/libcrypto.so == cannot open /usr/lib/libssl.so  (BUG-A1-12c)
```

Two different failure sites, and two different missing libraries, are reported as
the same failure. Stripping the *directory* while keeping basename and
`:line:col` fixes all three without losing path stability.

### BUG-A1-13b — container and CI paths are not normalized at all

`runner.signature.test.ts`

The allowlist misses every common CI and container root, so the same failure
fingerprints differently on a laptop and in CI: `/app`, `/github/workspace`,
`/workspace`, `/builds`, `/root`, `/data` all survive normalization.

### BUG-A1-24 — a harness error escapes as an exception instead of an `error` result

`runner.classification.test.ts` · rule 4

`runVariant` calls `mkdtempSync(join(tmpdir(), 'blindspot-run-'))` (runner.ts:227)
outside the try/catch that builds error results. With `TMPDIR` pointing at a
missing directory the promise rejects:

```
Error: ENOENT: no such file or directory, mkdtemp '.../no-such-tmp-dir/blindspot-run-XXXXXX'
```

`runMatrix` has no catch, so one unwritable temp dir aborts the entire matrix and
the user gets a stack trace rather than a set of `error` outcomes. Every other
harness failure in this file is correctly modelled as `outcome: 'error'`; this
one is not.

### BUG-A1-11 — the rule-2 guard turns a legal registry into a crash

`verdict.honesty.test.ts`

`assertNoSafe` inspects the statement *after* variant ids are interpolated, so a
sandbox/permissions axis with the natural variant names makes the pure function
throw:

```ts
[ mkBaseline('sandbox', 'safe', 'pass'), mkResult('sandbox', 'unsafe', 'fail') ]
// Error: Verdict statement must never contain "safe": Environment-attributed:
//        fails under sandbox=unsafe, passes under sandbox=safe.
```

A real `env_attributed` finding is destroyed by the honesty check meant to
protect it. `\bsafe\b` also matches `safe-mode` and any axis id containing the
word. The guard belongs on the fixed prose, not on interpolated identifiers.

### BUG-A1-19 — one verdict both attributes to an axis and reports it untested

`verdict.honesty.test.ts` · rule 3

Registry `[locale(exercised: false)]` with locale evidence present yields
`attributedAxes: ['locale']` *and* `untestedAxes: [{ id: 'locale', reason:
'Locale / collation not varied in this matrix.' }]`. The UI will render "attributed
to locale" beside "locale: not varied in this matrix". Same root cause as
BUG-A1-06: the blindspot list ignores evidence.

### BUG-A1-10 — baselines that disagree still produce "environment does not localize the cause"

`verdict.honesty.test.ts`

Minimal input: `[ locale/C baseline pass, timezone/UTC baseline fail ]`

Output: `kind: likely_real`, `"Likely real: failures observed with no
within-axis disagreement; environment does not localize the cause."`

Two baseline runs disagreeing means either the repro is nondeterministic or the
two base environments are not equivalent (they are not: each axis baseline sets
only its own variables). Both readings are direct evidence that something
environmental matters, and the sentence rules the environment out. The third
`likely_real` branch is reached by any cross-axis divergence and never inspects
whether baselines agree.

---

## Low — registry validation holes

All in `axes.invariant.test.ts`. Each is a vacuous-check of the bug-2 shape, and
each currently passes validation:

- **BUG-A1-20 / BUG-A1-20b** — an axis with `variants: []` and
  `exercised: true`. `for (const variant of [])` never runs, so validation is
  vacuously satisfied. The axis can only ever produce an unattributable baseline
  run, yet it counts as coverage and is not reported as a blindspot.
- **BUG-A1-21** — duplicate axis ids. Every lookup is `registry.find(a => a.id
  === id)`, first match wins, so the second entry's fidelity, description and
  `exercised` flag are unreachable. Feeds BUG-A1-08b.
- **BUG-A1-22** — a variant id equal to the baseline id. Renders as `fails under
  x=dup, passes under x=dup`, indistinguishable from BUG-A1-01.

---

## Notes and recorded exposures (not ranked as bugs)

- **NOTE-A1-17 — `computeVerdict` is pure, but its module is not.** `verdict.ts`
  imports `axes.ts`, whose top-level `export const registry = buildRegistry()`
  shells out to up to eight `python3 -c` probes via `execFileSync` (5s timeout
  each), calls `existsSync`, and reads `process.env.BRIGHTDATA_PROXY_URL`. So
  importing the "no I/O, no clock" module spawns subprocesses, and the blindspot
  list — the product's headline output — is host- and env-dependent and not
  reproducible across machines. A slow or hanging `python3` on `PATH` stalls
  import for up to 40s. Consider a lazily built registry.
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
- **NOTE-A1-15d — the signal branch is not fault-aware beyond a fixed set.**
  `PROGRAM_FAULT_SIGNALS` is correct; note that a `SIGKILL` from an OOM killer
  under the memory axis is a program-level event that lands in the harness-error
  branch.
- **Concurrency risk (no test).** `runMatrix` now runs 4 variants at once
  sharing a timeout budget, so a timeout — classified `error` — is partly a
  function of the harness's own load. Under load, coverage silently shrinks and,
  via BUG-A1-06, the shrinkage is not reported. `[HOLDS] concurrency does not
  change the order or content of results` locks result ordering.

---

## Attacked and NOT broken (this is evidence too)

- **Rule 5 — never `not_proven` when a failure was observed.** Seven shapes:
  lone fail; baseline pass + variant fail; baseline fail + variant pass (the
  hand-found bug 1, still fixed); a fail buried among errors; a fail buried
  among passes; a fail with no baseline run at all; two non-baseline variants
  disagreeing. All positive. I could not construct any input that reaches
  `not_proven` with a `fail` present — the two `not_proven` branches are guarded
  by `completed.length === 0` and `fails.length === 0`, which are jointly
  exhaustive of the no-failure case.
- **Rule 2 — never claim safety.** Eight statement shapes checked for `safe`
  (any casing), plus "no bug" and "not affected". No path emits a safety claim.
  The only weakness is the guard's own throw (BUG-A1-11).
- **Rule 1 — no reproduction without a failure.** All-pass, all-error,
  pass+error, and empty all give `not_proven`. No positive verdict was
  reachable without an `outcome === 'fail'` in evidence.
- **Rule 6 for the empty case.** Hand-found bug 2 stays fixed: `[]` with a
  populated registry, and `[]` with an empty registry, both give `not_proven`
  with a statement that says nothing was executed. The remaining rule-6 holes
  are all n=1 or duplicate-input, not n=0.
- **`attributedAxes` structural invariants.** Across twelve shapes: non-empty
  iff `env_attributed`, always sorted and unique, never populated for
  `likely_real` or `not_proven`, and every attributed axis always has a real
  failing run behind it.
- **Purity of the function itself.** Does not read the clock (verified with
  `Date.now` and the `Date` constructor stubbed to throw), does not mutate
  frozen inputs, deterministic on repeat, and `kind`/`statement`/`attributedAxes`
  are invariant under result reordering (only `evidence` order follows input).
  Mutating the returned `evidence` cannot corrupt the caller's array.
- **Runner outcome mapping.** Exit 0/1/2/126/127/139/255 and 99 all classify
  correctly; nothing non-zero was ever promoted to `pass`; exit 99 is `error`
  even when silent, and carries a readable reason. Missing `run.sh`,
  non-executable `run.sh`, a missing corpus dir, a timeout, and a proxy variant
  with no `BRIGHTDATA_PROXY_URL` are all `error`, never `fail`. Host `LC_ALL`
  and `TZ` do not leak into a run that did not declare them.
- **Signal classification (recently fixed by B1, now locked).** In the revision
  I audited at the start of this session, `if (signal)` routed every signal
  death to `errorResult`, so a genuine `SIGSEGV` — the flagship `stack-depth`
  crash — was deleted from the evidence set. `PROGRAM_FAULT_SIGNALS` fixes it.
  Three tests now pin it: raw `SIGSEGV` is `fail`; the shell-reported form
  (exit 139) is `fail`; and the two agree regardless of whether the variant
  carries a `ulimit` (which decides whether bash stays resident and therefore
  which of the two paths runs). Please keep these — the classification depends
  on an accident of bash's implicit-exec optimisation.
- **Signature stability for the noise it targets.** Pids in `pid=N` and
  `process N` form, hex addresses, macOS temp paths, home-relative checkout
  paths, ms/s durations, ISO timestamps, whitespace, blank-line padding and
  trailing newlines are all normalized away; genuinely different assertion
  values, failure kinds, dates and countries stay distinct; the exit code
  participates; a pass signature is not confusable with a failure signature.
