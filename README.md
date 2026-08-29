# Blindspot

**An agent that refuses to claim a bug is reproduced until independent
environments disagree in a way that localizes the cause.**

Most reproduction tooling runs your bug in one sandbox and reports pass or
fail. A sandbox is one point in a very large space, and a pass there is not
evidence of correctness — it is evidence that you tested one configuration.

Blindspot takes a bug report, runs it across environments that differ by
**exactly one declared variable each**, and returns one of three answers:

- **Likely real** — it failed everywhere, so the environment does not explain it.
- **Environment-attributed** — it failed only where one specific axis changed,
  and that axis is named.
- **Not proven** — nothing failed, followed by an explicit list of everything
  that was never varied.

That third outcome is the point. Agreement between two environments is only
coverage, not evidence, and correlated blind spots produce agreement that
looks like a clean bill of health.

## How it works

Intake pulls a live bug report through Bright Data and extracts a structured
brief. When the page structure changes underneath it, the agent repairs its own
extractor in a sandbox and re-fetches rather than failing.

Execution fans out across the axis registry. Locale, timezone, thread stack
size, runtime version, and network egress are varied one at a time. Network
egress uses Bright Data's residential and mobile proxies, which means "the
network" is a real experimental variable rather than a datacenter IP pretending
to be the world.

The verdict is a pure function over the results and the registry. Nothing
irreversible happens without a human approval step.

## Architecture

| Package | Role |
| --- | --- |
| `packages/contract` | Frozen shared types. The interface every workstream compiles against. |
| `packages/envlab` | MCP server: axis registry, runner, verdict engine. |
| `packages/intake` | Bright Data fetch, schema-validated extraction, self-repair. |
| `packages/ui` | Three-card interface. |
| `corpus/` | Repro scripts that each fail on exactly one axis. |

Built on [TrueForge](https://github.com/truefoundry/trueforge) for the agent
loop, subagents, and approval gates.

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

**Most axes are declared but not exercised.** libc, architecture, page size,
filesystem case sensitivity, memory, and CPU count cannot be varied from a
single process on one machine. They are in the registry precisely so they show
up in the blindspot list rather than being quietly forgotten.

**The network axis needs credentials.** Without `BRIGHTDATA_PROXY_URL` it is
unexercised and reported as such.

## Status

Hackathon prototype. See `AGENTS.md` for the working agreement.
