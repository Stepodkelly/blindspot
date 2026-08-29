/**
 * Shared contract for Blindspot.
 *
 * FROZEN INTERFACE. Every package depends on these types. If a change is
 * unavoidable, it must be agreed across all packages before it lands, because
 * four workstreams compile against this file in parallel.
 */

// ---------------------------------------------------------------------------
// Environment axes
// ---------------------------------------------------------------------------

/**
 * Whether a variant reproduces the real condition or approximates it.
 * A simulated variant is still useful evidence, but the verdict must say so:
 * `ulimit -s 128` mimics musl's small default thread stack without being musl.
 */
export type Fidelity = 'native' | 'simulated';

export interface Ulimits {
  /** `ulimit -s`, kilobytes. */
  stackKb?: number;
  /** `ulimit -v`, kilobytes. */
  memKb?: number;
  /** `ulimit -n`. */
  nofile?: number;
}

export interface ProxySpec {
  provider: 'brightdata';
  type: 'residential' | 'mobile' | 'datacenter';
  /** ISO 3166-1 alpha-2, lowercase. */
  geo: string;
}

/**
 * One concrete setting of a single axis.
 *
 * INVARIANT: a Variant changes exactly one axis relative to the baseline.
 * Attribution is only deductive because of this. Two-axis variants make the
 * whole product dishonest, so they are rejected at registry load.
 */
export interface Variant {
  /** Unique within its axis. e.g. "en_US.UTF-8" */
  id: string;
  /** Display string. Kept short: this is the only text in a matrix row. */
  label: string;
  env?: Record<string, string>;
  ulimit?: Ulimits;
  proxy?: ProxySpec;
  /** Shell prefix applied before the repro command, e.g. an interpreter swap. */
  commandPrefix?: string;
}

export interface Axis {
  /** e.g. "locale" */
  id: string;
  /** e.g. "Locale" */
  label: string;
  /** Why this axis can cause real-world divergence. Shown under disclosure. */
  description: string;
  fidelity: Fidelity;
  baseline: Variant;
  variants: Variant[];
  /**
   * False means declared but never run. Unexercised axes are the blindspot
   * list. This is the honest core of the product: the report of what was NOT
   * tested is computed from the registry, never hardcoded.
   */
  exercised: boolean;
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

export type Outcome = 'pass' | 'fail' | 'error';

/**
 * Corpus convention: a repro exits 99 when it could not run at all — a missing
 * prerequisite, no network, an unavailable locale. The runner MUST map this to
 * `outcome: 'error'`, never `'fail'`.
 *
 * Treating "could not run" as "failed" would let a broken harness manufacture
 * evidence of a bug, which is the exact failure this product exists to prevent.
 */
export const EXIT_CANNOT_RUN = 99;

export interface RunResult {
  axisId: string;
  variantId: string;
  isBaseline: boolean;
  outcome: Outcome;
  exitCode: number | null;
  /**
   * Normalized failure fingerprint used to decide whether two environments
   * failed the *same* way. Raw stderr is too noisy to compare directly:
   * addresses, pids, temp paths and timings differ every run.
   */
  signature: string;
  stdout: string;
  stderr: string;
  durationMs: number;
  startedAt: string;
}

export interface ReproSpec {
  id: string;
  label: string;
  /** Path relative to corpus/, containing an executable `run.sh`. */
  dir: string;
  /** Axis this corpus entry is expected to be attributed to. Demo assertion. */
  expectedAxis: string | null;
  timeoutMs: number;
}

// ---------------------------------------------------------------------------
// Verdict
// ---------------------------------------------------------------------------

export type VerdictKind =
  /** Every completed run failed. No single axis explains it. */
  | 'likely_real'
  /**
   * Changing exactly one axis changed the outcome.
   *
   * DIRECTION-AGNOSTIC. Baseline passing while a variant fails, and baseline
   * failing while a variant passes, are the same finding: one variable flips
   * the result, so that variable is implicated. The inverse case is arguably
   * the more useful of the two because it names the configuration that works.
   */
  | 'env_attributed'
  /** Nothing failed. NOT the same as "no bug". */
  | 'not_proven';

export interface UntestedAxis {
  id: string;
  label: string;
  reason: string;
}

export interface Verdict {
  kind: VerdictKind;
  /** Populated only for 'env_attributed'. */
  attributedAxes: string[];
  /** One sentence for the hero card. Must never contain the word "safe". */
  statement: string;
  /** Derived from registry axes where exercised === false. Never hardcoded. */
  untestedAxes: UntestedAxis[];
  evidence: RunResult[];
}

/**
 * Pure. No I/O, no clock, no model calls.
 *
 * Honesty rules enforced here and asserted in tests:
 *  1. Never report reproduction without at least one `outcome === 'fail'`.
 *  2. Never emit a claim of safety. 'not_proven' is the strongest negative.
 *  3. `untestedAxes` is non-empty whenever the registry has unexercised axes,
 *     including when the verdict is 'likely_real'.
 *  4. `outcome === 'error'` is not evidence of a bug. Harness failure and
 *     program failure are different things and must not be conflated.
 *  5. Never return 'not_proven' when a failure was observed. Under-reporting a
 *     real reproduction is the worst error this product can make — it is the
 *     precise inverse of its thesis. If something failed, the verdict is
 *     'likely_real' or 'env_attributed', never 'not_proven'.
 *  6. NO VACUOUS CLAIMS. A positive verdict requires positive evidence.
 *     `[].every(...)` is `true`, so any "everything failed" test must first
 *     assert that something actually ran. Zero completed runs is 'not_proven',
 *     and the statement must say that nothing was executed rather than
 *     implying a clean result. An empty matrix is the absence of evidence, and
 *     a system that manufactures a conclusion from it is worse than useless
 *     here — inventing findings is the one thing this product must never do.
 *
 * Decision procedure, over completed runs only (pass | fail, never error):
 *  - Nothing completed                 -> 'not_proven' (nothing was executed)
 *  - No failures anywhere              -> 'not_proven'
 *  - Some axis has runs that disagree  -> 'env_attributed', naming those axes
 *  - Everything that completed failed  -> 'likely_real'
 */
export declare function computeVerdict(
  results: RunResult[],
  registry: Axis[],
): Verdict;

// ---------------------------------------------------------------------------
// Intake
// ---------------------------------------------------------------------------

export interface ReproBrief {
  sourceUrl: string;
  fetchedAt: string;
  observed: string;
  expected: string;
  steps: string[];
  versionHints: string[];
  envHints: string[];
  /** Which scrapers/<host>.yaml produced this, for provenance in the UI. */
  extractorVersion: string;
  /** True when the extractor was regenerated during this fetch. */
  repaired: boolean;
}

export interface ExtractionFailure {
  reason: 'no_match' | 'schema_invalid' | 'empty';
  detail: string;
  /** Saved HTML path. Makes the repair demo deterministic and replayable. */
  snapshotPath: string;
}

// ---------------------------------------------------------------------------
// MCP tool surface exposed to TrueForge
// ---------------------------------------------------------------------------

export interface ListAxesResult {
  axes: Axis[];
}

export interface RunMatrixInput {
  reproId: string;
  /** Axis ids to exercise. Omitted means every axis marked exercised. */
  axisIds?: string[];
}

export interface RunMatrixResult {
  results: RunResult[];
  verdict: Verdict;
}

export interface GetBlindspotsInput {
  variedAxisIds: string[];
}

export interface GetBlindspotsResult {
  untested: UntestedAxis[];
}

/** The only irreversible action. Must sit behind a TrueForge approval gate. */
export interface PostFindingInput {
  brief: ReproBrief;
  verdict: Verdict;
  target: { kind: 'github_issue_comment' | 'dry_run'; ref: string };
}

export interface PostFindingResult {
  posted: boolean;
  url: string | null;
}
