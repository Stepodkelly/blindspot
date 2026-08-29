---
description: Blindspot intake scrapers — declarative YAML extractors, Bright Data fetch, self-repair
globs:
  - packages/intake/**
  - packages/intake/scrapers/**
alwaysApply: false
---

# Blindspot intake scrapers

You maintain the HTML → `ReproBrief` pipeline in `packages/intake`. Scraper
settings live in-repo as versioned YAML, not one-off shell commands. When a
target page changes, repair the extractor against a saved snapshot — do not
hand-tweak selectors in chat and walk away.

## Layout

| Path | Role |
| --- | --- |
| `packages/intake/scrapers/<host>.yaml` | Declarative extractor config (committed, reusable) |
| `packages/intake/snapshots/` | Raw HTML written on every fetch (repair input) |
| `packages/intake/repairs/` | JSON provenance logs of selector regenerations |
| `packages/intake/fixtures/` | Offline HTML for demos when network is unavailable |
| `packages/intake/src/fetch.ts` | Bright Data or plain `undici` fetch |
| `packages/intake/src/extract.ts` | Apply YAML → validate `ReproBrief` |
| `packages/intake/src/repair.ts` | Regenerate YAML from snapshot (heuristic / optional LLM) |
| `packages/intake/src/cli.ts` | `intake <url>` CLI |
| `packages/intake/src/index.ts` | `fetchAndExtract()` programmatic API |

## Scraper YAML format

One file per host. Example: `scrapers/status.hashicorp.com.yaml`.

```yaml
version: "1.0.0"
host: status.hashicorp.com
sourceUrlDefault: "https://status.hashicorp.com/incidents/..."
fields:
  observed:
    selector: "p.observed"          # CSS-ish: tag.class, #id, tag[attr], "parent child"
    regex: null                     # optional capture / filter
    followHeading: null             # optional: take selector after matching h1–h6 text
    dtLabel: null                   # optional: take <dd> after <dt> containing this text
  expected:
    selector: "p.expected"
  steps:
    selector: "ol.repro-steps li"
    multi: true                     # collect all matches → string[]
  versionHints:
    selector: "p.version-hints"
    split: ";|,"                    # split one match into string[]
  envHints:
    selector: "p.env-hints"
    split: "\\."
```

Fields map 1:1 onto `ReproBrief`: `observed`, `expected`, `steps`,
`versionHints`, `envHints`. Bump `version` on every committed change.

## Fetch / env vars

Read credentials from the environment. Never hard-fail if they are missing —
fall back to plain `undici` and set `usedPlainFetch: true` on the result.

Every network fetch is bounded by `AbortSignal.timeout`. Default is **1000ms**
(fail-fast for captive-portal / venue Wi-Fi). Override with `timeoutMs` on
`fetchPage` / `fetchAndExtract`, or `INTAKE_FETCH_TIMEOUT_MS` (use `8000` for
Bright Data / slow links). On timeout, throw `FetchTimeoutError` — never return
an empty brief, and **never** enter the repair path (a hung peer is not evidence
that selectors are stale).

| Variable | Purpose |
| --- | --- |
| `BRIGHTDATA_API_KEY` | Web Unlocker bearer token |
| `BRIGHTDATA_ZONE` | Unlocker zone name |
| `BRIGHTDATA_PROXY_URL` | Prefer proxy path when set (overrides unlocker) |
| `BRIGHTDATA_UNLOCKER_URL` | Optional Unlocker endpoint override |
| `INTAKE_FETCH_TIMEOUT_MS` | Network budget (default 1000; 8000 for slow links) |
| `OPENAI_API_KEY` | Optional LLM repair polish (heuristic must work without it) |
| `OPENAI_MODEL` | Optional model id (default `gpt-4o-mini`) |

Every successful fetch writes `snapshots/<host>-<timestamp>.html`.

## Repair flow (required behaviour)

1. Extract with the current `scrapers/<host>.yaml`.
2. On `ExtractionFailure` (`no_match` | `schema_invalid` | `empty`), run repair
   against the **saved snapshot**, not a live re-fetch.
3. Propose new selectors (heuristic: semantic classes, labelled headings +
   adjacent content, `dt`/`dd`, lists, JSON-LD/microdata; optional LLM if
   `OPENAI_API_KEY` is set).
4. **Validate** the proposed config on that same HTML. Only then write YAML
   with a bumped `version` and append a log under `repairs/`.
5. Re-extract and return `ReproBrief` with `repaired: true`.

Fetch errors (including timeouts) skip steps 2–5 entirely.

## Heuristic repair — honest boundary

Do not claim "self-repairing scraper" without this scope. The credential-free
heuristic is real and demoed, but it is **not** a general HTML understanding
system.

| Field | Recovers reliably when… | Often needs a host-specific hint when… |
| --- | --- | --- |
| `steps` | An `ol`/`ul` follows a heading/label containing steps/repro/timeline | Steps are prose paragraphs, screenshots, or nested in shadow DOM |
| `observed` | Semantic class (`observed`, `impact`), `itemprop=description`, JSON-LD `description`, or a labelled heading with adjacent text / `dt`/`dd` | The failure is only in an image, a PDF, or untitled free text |
| `expected` | Labelled heading ("Expected behaviour"), `dt`/`dd`, or class `expected` | The page never names the expected behaviour (common on status pages that only narrate impact) — **this is the weakest field** |
| `versionHints` | A version/affects heading, `dt`/`dd`, or class `version-hints` | Versions appear only inside prose without a label |
| `envHints` | An environment/region heading, `dt`/`dd`, or class `env-hints` | Locale/OS cues are buried in comments or unrelated sidebars |

The HashiCorp demo fixture recovers all five fields after a simulated break
because the snapshot has stable semantic classes (`p.observed`, `p.expected`,
`ol.repro-steps li`, …). That is a fair demo of break-and-recover on a page we
own the shape of; it is **not** proof that an arbitrary forum thread will
reseed a complete `ReproBrief` with no host YAML.

What the optional LLM path adds: proposing selectors on pages that lack
labels/classes/`dt`/`dd`, and disambiguating when several candidate blocks
match. It does not remove the validate-against-snapshot gate, and the stage
demo must not depend on it.

## Commands

```bash
npx tsc -b packages/contract packages/intake

# offline normal path
node packages/intake/dist/cli.js --fixture

# offline break-and-recover demo (<10s)
node packages/intake/dist/cli.js --fixture --simulate-break

# restore demo scraper after experiments
node packages/intake/dist/cli.js --restore-scraper
```

Programmatic: `import { fetchAndExtract } from '@blindspot/intake'`.

## Demo target

Default page: HashiCorp Status incident HTML
(`https://status.hashicorp.com/incidents/api-latency-elevated-us-east-1`).
Chosen because it is a vendor incident page with no public bug-report API —
scraping a GitHub issue would be sponsor-checkbox behaviour. A fixture under
`fixtures/` keeps the demo offline-safe.

## Do not

- Edit `packages/contract` (frozen).
- Commit one-off scrape scripts instead of updating `scrapers/<host>.yaml`.
- Claim repair succeeded without validating against the snapshot.
- Depend on `OPENAI_API_KEY` for the stage demo.
- Overclaim heuristic repair as universal — cite the boundary table above.
- Treat a fetch timeout as an extraction failure or feed it into repair.
