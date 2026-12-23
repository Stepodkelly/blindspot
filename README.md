# Blindspot

**Blindspot reruns test cases across environments to find which settings
trigger a failure and report what remains untested.**

Most reproduction tooling runs your bug in one sandbox and reports pass or
fail. A sandbox is one point in a very large space, and a pass there is not
evidence of correctness — it is evidence that you tested one configuration.

Blindspot takes a bug report, runs it across environments that differ by
**exactly one declared variable each**, and returns one of four answers:

- **Likely real** — all completed runs failed across at least two distinct configurations.
- **Environment-attributed** — changing one setting produced a stable pass
  in one configuration and a stable failure in another.
- **Reproduced, unattributed** — a failure occurred, but flaky results or
  insufficient comparisons prevented attribution.
- **Not proven** — no program failure was established. Errors in the test
  harness are reported separately.

The last two are the point. Agreement between two environments is only
coverage, not evidence, and correlated blind spots produce agreement that
looks like a clean bill of health. A comparative claim requires a comparison:
neither of the first two verdicts is reachable unless at least two distinct
configurations actually completed.

## How it works

Intake pulls a live bug report and extracts a structured brief. When the page
structure changes underneath it, the agent rewrites its own extraction
selectors, re-fetches, and records the repair rather than failing silently.

The [runner](packages/envlab/src/runner.ts) runs configurations concurrently,
varying one setting at a time. Local tests cover locale, time zone and thread
stack size. [Daytona sandboxes](packages/envlab/src/daytona.ts) let the runner
compare Python versions, libc implementations, memory limits and CPU counts.

The verdict is a pure function over the results and the registry. Nothing
irreversible happens without a human approval step.

## Architecture

| Package | Role |
| --- | --- |
| `packages/contract` | Shared types and the honesty rules. The interface every workstream compiles against. |
| `packages/envlab` | MCP server: axis registry, runner, verdict engine. |
| `packages/intake` | Bright Data fetch, schema-validated extraction, self-repair. |
| `packages/ui` | Three-card interface. |
| `corpus/` | Repro scripts that each fail on exactly one axis. |

`packages/envlab` exposes its tool surface over MCP so the axis registry,
matrix runner, and verdict engine can be driven by an agent harness such as
[TrueForge](https://github.com/truefoundry/trueforge). The posting tool is the
only irreversible action and is designed to sit behind a harness approval gate.

**Not yet wired to a harness.** The MCP server is real and the approval
boundary is real, but nothing currently drives them through TrueForge. Saying
otherwise would be the same defect this project exists to catch.

## Scope, stated plainly

This project is about the honesty of a verdict, so it should be honest about
itself.

**Reproduction scripts are a fixed corpus, not generated.** A real version of
this would synthesize a repro from the extracted brief. Blindspot does not. The
demo maps a known source to a known case in `corpus/`, and the interesting work
happens after that point — running it across environments and deciding what the
disagreement means.

**One axis is simulated.** `stack` uses `ulimit -s 128` to approximate musl's
small default thread stack. It reproduces the same class of failure without
being musl, and every verdict citing it says so.

**Daytona is optional.** Set `DAYTONA_API_KEY` in the server environment
before startup to enable sandbox runs. Without a key, the runner lists
those settings as untested and skips the sandbox runs. CPU architecture,
page size and filesystem case sensitivity remain untested on both backends.

**The network axis needs credentials.** Without `BRIGHTDATA_PROXY_URL` it is
unexercised and reported as such.

## How we know the verdicts are honest

The verdict engine was built by one set of agents and attacked by another, with
a shared contract between them. The attackers were not asked to write coverage;
they were asked to make the system lie.

They succeeded repeatedly, and the most useful finding was structural. Three
bugs that looked unrelated turned out to be one defect:

> A guard that counts *runs* cannot defend a claim about *configurations*.

`[].every(...)` is vacuously true, so a verdict with **zero** completed runs
could assert a bug with no data behind it. The same shape at n=1 let a single
failing run claim the environment did not explain it. At n=2 with a multiplicity
of one, a configuration that contradicted itself on rerun was laundered into an
attribution reading *"fails under locale=en_US.UTF-8, passes under
locale=en_US.UTF-8"*.

The third instance appeared **inside the patch for the first two**: the fix
counted distinct variant ids, but a variant id is only unique within its axis,
so two genuinely different configurations collapsed into one and real evidence
was thrown away. That failure ran the opposite direction from every other bug
found — the system under-claiming, hiding behind uncertainty it had already
resolved. Refusing to conclude when you do have grounds is its own dishonesty,
and it is the one a rule set biased against over-claiming will not catch.

Statements are order-invariant for the same reason. The matrix runs
concurrently, so identical evidence could otherwise produce different wording
depending on arrival order — and the statement is what gets posted to a public
issue.

`packages/envlab/test/FINDINGS.md` has the full write-up, including a
prediction the adversary made that turned out to be wrong.

## Running it

```bash
npm install
npm run build
npm test        # 227 tests across 8 files

node packages/server/dist/index.js          # HTTP bridge on :8787
npm run dev -w @blindspot/ui                # interface on :5173
```

`GET /api/repros` lists the corpus. An unknown repro id returns 404 with the
valid ids rather than a plausible-looking verdict.

## Status

Hackathon prototype. See `AGENTS.md` for the working agreement and
`DEMO.md` for the walkthrough.
