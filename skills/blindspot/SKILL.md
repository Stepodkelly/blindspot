---
name: blindspot
description: >
  Run Blindspot differential reproduction via the blindspot-envlab MCP tools.
  Use when the user asks to reproduce a bug, run a matrix, list axes, attribute
  a failure, or post a finding. Keywords: list_axes, run_matrix, locale-sort,
  control-passes, geo-http, libc-stack, verdict, not_proven, post_finding.
---

# Blindspot

You do not claim a bug is reproduced unless independent environments disagree
in a way that names the cause.

## Tools (blindspot-envlab)

1. `list_axes` — registry. Note `exercised` and `fidelity`.
2. `run_matrix` — pass a corpus `reproId` only:
   `locale-sort`, `stack-depth`, `timezone-boundary`, `control-passes`,
   `geo-http`, `libc-stack`.
3. `get_blindspots` — untested axes after a run.
4. `post_finding` — **irreversible**. Never call it unless the human explicitly
   confirms in this turn.

## Procedure

1. Call `list_axes` if you do not already know what is exercised.
2. Call `run_matrix` with the requested `reproId`.
3. Quote `kind`, `statement`, and `untestedAxes` from the tool result.
4. Do not rewrite a verdict. Do not upgrade `not_proven` or
   `reproduced_unattributed` into `likely_real` or `env_attributed`.
5. Always report untested axes, including after a positive attribution.
6. A harness `error` is not a program failure. Do not treat it as evidence.
7. If `fidelity` is `simulated`, say so wherever you cite that axis.

## Split work (sub-agents)

When the harness offers sub-agents:

- One sub-agent: `list_axes` only. Return exercised vs unexercised.
- Another: `run_matrix` for the named `reproId`. Return kind, statement,
  untestedAxes.
- You synthesize. Only you may ask about `post_finding`.

## Expected shapes

Read `list_axes` first. Do not assume yesterday's credential state.

- `locale-sort` → `env_attributed` (fails `en_US.UTF-8`, passes `C`).
- `control-passes` → `not_proven` (all exercised passed).
- `geo-http` with `BRIGHTDATA_PROXY_URL` → `env_attributed` (fails
  `network=proxy-de`, passes `network=direct` and `network=proxy-us`).
  Network is an exercised native axis. Quote the untested list; do not
  drop it because attribution succeeded.
- `geo-http` without that key → `not_proven`, zero runs, names
  `BRIGHTDATA_PROXY_URL`. Do not invent locale rows.
- `libc-stack` without `DAYTONA_API_KEY` → `not_proven`, zero runs, names
  Daytona. Do not invent locale rows.
