# Demo

Six minutes. The arc is: **the web changed → the agent recovered → the bug was
attributed → the agent said what it still does not know.**

The last beat is the one to land. Anything can show a green check.

## Before you start

Build the workspaces with `npm run build` after installing dependencies.
For the local walkthrough, start the server with `DAYTONA_API_KEY` and
`BRIGHTDATA_PROXY_URL` unset. Enabling either changes which settings are tested.

```bash
node packages/server/dist/index.js     # :8787 — leave running
npm run dev -w @blindspot/ui           # :5173
```

Confirm both are live:

```bash
curl -s localhost:8787/api/health | grep -o '"ok":true'
```

If you restart the bridge from a terminal that later closes, the process dies
with it. Keep it in its own window.

---

## 1 · The premise (30s)

> Reproduction tooling runs your bug in one sandbox and tells you pass or fail.
> A sandbox is one point in a very large space. A pass there isn't evidence of
> correctness — it's evidence you tested one configuration.
>
> Blindspot runs the bug across environments that differ by exactly one declared
> variable. A failure can establish reproduction. Identifying a trigger
> requires a stable pass and failure under different values of that variable.

## 2 · Intake, and the page changes underneath it (90s)

Paste a live status-page incident URL. The agent fetches it through Bright Data
and extracts a structured brief — observed, expected, steps, version hints.

Then **tick "simulate break"** and re-run.

> This is the failure mode every scraper has. The page structure changed, the
> selectors miss, and the tool silently returns nothing — or worse, returns a
> partial brief and carries on.

The agent detects the extraction failure, rewrites its own selectors in a
sandbox, re-fetches, and produces the same brief. The scraper version increments
on each repair. Point at that number: it's an audit trail, not a retry loop.

**If live fetch is slow or blocked**, tick "fixture" — the recovery arc is
identical and runs offline. Say you're using the cached page; don't hide it.

## 3 · Attribution (90s)

Select **`locale-sort`** and run the matrix. Six runs, three axes, one variable
each:

```
locale/C                     pass   (baseline)
locale/en_US.UTF-8           fail
timezone/UTC                 pass   (baseline)
timezone/Pacific/Auckland    pass
stack/stack-8192             pass   (baseline)
stack/stack-128              pass
```

> Environment-attributed: fails under locale=en_US.UTF-8, passes under locale=C.

> One axis flipped the result. The other two didn't move it at all. That's what
> makes this an attribution instead of a guess — not that it failed, but that we
> changed one variable and the outcome followed.

## 4 · The verdict that refuses (60s)

**This is the demo.** Select **`control-passes`** and run it.

Everything passes. The tool does not say "looks good":

> Not proven — followed by eight axes it never varied, each with a reason.

> Agreement between two environments is coverage, not evidence. If both
> environments share a blind spot, they'll agree — and that agreement looks
> exactly like a clean bill of health. So when nothing fails, we say what we
> didn't test rather than implying we tested everything.

Open the untested list. libc, architecture, page size, filesystem case
sensitivity, memory, CPU count — each says *why* it couldn't be varied, not just
that it wasn't.

## 5 · Declining to run at all (30s)

Select **`geo-http`**. Zero runs.

> Not proven: this repro targets the network axis, which cannot be exercised —
> BRIGHTDATA_PROXY_URL unset. Unrelated axes were intentionally not run; they
> cannot evidence a network-dependent bug.

> It could have run this against locale and timezone and shown you six green
> rows. Those rows would have been real and completely meaningless — a
> network-dependent bug can't be evidenced by changing the timezone. So it runs
> nothing and tells you exactly which credential is missing.

*(With `BRIGHTDATA_PROXY_URL` set, this becomes a live network attribution
instead: US egress passes, DE egress fails.)*

## 6 · The approval gate (30s)

Click **Post finding**. Nothing posts until a human confirms.

> The agent writes to a public issue tracker. That's irreversible and it's
> attached to your name, so it's gated — and it posts the untested list along
> with the verdict.

## 7 · Close (60s)

> One set of agents built the verdict engine. Another set was pointed at it and
> told to make it lie.

> They found three bugs that looked unrelated and turned out to be one defect: a
> guard that counts *runs* cannot defend a claim about *configurations*.
> `[].every(...)` is vacuously true, so a verdict with zero runs could assert a
> bug with no data at all. The same shape at n=1 let a single failing run claim
> the environment didn't explain it. At n=2, a configuration that contradicted
> itself on rerun produced "fails under locale=en_US.UTF-8, passes under
> locale=en_US.UTF-8."

> The third instance showed up inside the patch for the first two. And it ran the
> other way — the system *under*-claiming, throwing away real comparisons and
> hiding behind uncertainty it had already resolved. Refusing to conclude when
> you do have grounds is its own kind of dishonesty, and it's the one a rule set
> built to prevent overclaiming will never catch on its own.

> The suite has 227 tests. See the [findings](packages/envlab/test/FINDINGS.md).

---

## If something breaks

| Symptom | Do this |
| --- | --- |
| Bridge not responding | Restart it; the UI shows a connection error rather than stale results |
| Live fetch hangs | Tick "fixture" and say so — intake times out at 1s by design |
| A repro errors | Say so and move on; an `error` is a harness failure and never counts as evidence |
| Asked about a dead axis | It's in the untested list with a reason — that's the feature, not an excuse |

**Don't claim the network axis works unless a proxy credential is loaded.** The
whole pitch is not overclaiming; check `/api/health` for
`brightData.credentialed` before saying it's live.

## Likely questions

**Are the repro scripts generated from the bug report?**
No. Fixed corpus, mapped from a known source. Stated in the README. The
interesting work is what happens after — running across environments and
deciding what the disagreement means.

**Is the stack axis really musl?**
No. `ulimit -s 128` approximates musl's small default thread stack. Same class
of failure, not the same libc — and every verdict citing it says "simulated."

**Why so many unexercised axes?**
The local demo skips Python version, libc, memory and CPU comparisons
because they require Daytona sandboxes. Network tests need a proxy.
Each verdict lists the settings that went untested and explains why.

**What if both environments are wrong the same way?**
Then they agree, and the tool reports `not_proven` with the untested list —
which is exactly the honest answer. It never upgrades agreement into a claim
of correctness.
