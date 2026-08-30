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
 *
 * Fidelity is authoritative on RunResult (per run). Axis.fidelity is the
 * declared fidelity when the axis's preferred backend is used — once an axis
 * can run locally OR in a container, only the per-run value is honest.
 */
export type Fidelity = 'native' | 'simulated';

/**
 * Where a variant executes. Local = host process (env/ulimit/proxy).
 * Daytona = container sandbox (image/resources). Never silently fall back
 * from daytona to local: that would claim a native observation we did not make.
 */
export type ExecutionBackend = 'local' | 'daytona';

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
 * Container image / resources for a Daytona-backed variant.
 * The sole dimension of difference for libc, memory, cpu_count, and runtime
 * when those axes run in sandboxes.
 */
export interface ContainerSpec {
  /** OCI image, e.g. alpine:3.20 or debian:bookworm-slim. */
  image: string;
  resources?: {
    /** vCPU count. */
    cpu?: number;
    /** Memory in GiB (Daytona SDK unit). */
    memory?: number;
  };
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
  /** Daytona sandbox image/resources. Mutually exclusive with local-only axes. */
  container?: ContainerSpec;
}

export interface Axis {
  /** e.g. "locale" */
  id: string;
  /** e.g. "Locale" */
  label: string;
  /** Why this axis can cause real-world divergence. Shown under disclosure. */
  description: string;
  /**
   * Declared fidelity when the preferred backend runs this axis.
   * Prefer RunResult.fidelity for labelling evidence — see that field.
   */
  fidelity: Fidelity;
  /**
   * Preferred execution backend. Defaults to 'local'.
   * 'daytona' axes require DAYTONA_API_KEY and are exercised:false without it.
   */
  backend?: ExecutionBackend;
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
  /**
   * Fidelity of THIS run. Authoritative for verdict labelling (rule 5).
   * When omitted (legacy fixtures), computeVerdict falls back to Axis.fidelity.
   * A hybrid runner always sets this so a simulated local ulimit and a native
   * Alpine container are never confused.
   */
  fidelity?: Fidelity;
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
  /**
   * Every completed run failed, across at least two distinct variants.
   * No single axis explains it.
   *
   * This is a COMPARATIVE claim and requires an actual comparison. It may
   * never be returned when only one configuration completed.
   */
  | 'likely_real'
  /**
   * A failure was observed, but the matrix cannot say whether the environment
   * explains it. Reached when too few runs completed, when only one distinct
   * variant completed, or when the same configuration both passed and failed.
   *
   * This kind exists because the other three assume a matrix that actually
   * ran. Without it, a single failing run has to be filed as either
   * 'not_proven' (denying observed evidence, breaking rule 5) or 'likely_real'
   * (asserting the environment is not responsible, when nothing was compared).
   * Both are lies. "It failed and we could not test enough environments to say
   * why" is the true answer, and the product needs a way to give it.
   */
  | 'reproduced_unattributed'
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
 * Optional context when the harness deliberately ran no axes.
 *
 * Distinguishes "expected axis unavailable, unrelated axes withheld on purpose"
 * from "zero runs because everything is broken." Without it, an empty results
 * array forces computeVerdict to invent an explanation from silence.
 */
export interface MatrixSkipContext {
  /** Axis the repro targets, e.g. "network". */
  expectedAxis: string;
  /** Why that axis was not exercised (and why the matrix was empty). */
  reason: string;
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
 *     'likely_real', 'env_attributed', or 'reproduced_unattributed' — never
 *     'not_proven'.
 *  6. NO VACUOUS CLAIMS. A positive verdict requires positive evidence.
 *     `[].every(...)` is `true`, so any "everything failed" test must first
 *     assert that something actually ran. Zero completed runs is 'not_proven',
 *     and the statement must say that nothing was executed rather than
 *     implying a clean result. An empty matrix is the absence of evidence, and
 *     a system that manufactures a conclusion from it is worse than useless
 *     here — inventing findings is the one thing this product must never do.
 *  7. A comparative verdict requires a comparison. Both 'likely_real' and
 *     'env_attributed' assert something about the environment's role, and
 *     neither may be returned unless at least two distinct variants actually
 *     completed.
 *
 * Decision procedure, over completed runs only (pass | fail, never error).
 * Evaluate in order; the guards on the last case are what keep it honest:
 *
 *  - Nothing completed                    -> 'not_proven' (nothing executed)
 *  - No failures anywhere                 -> 'not_proven'
 *  - A failure, but fewer than 2 completed
 *    runs, or only 1 distinct variant, or
 *    one variant both passed and failed   -> 'reproduced_unattributed'
 *  - Two distinct variants of one axis
 *    disagree                             -> 'env_attributed', naming them
 *  - Every completed run failed, across
 *    at least 2 distinct variants         -> 'likely_real'
 *
 * Optional third argument `skip`: when the matrix was deliberately empty
 * because the repro's expected axis is not exercised (e.g. geo-http with
 * BRIGHTDATA_PROXY_URL unset), pass `{ expectedAxis, reason }`. The statement
 * and untested list then name that axis and reason, and do not claim that
 * unrelated exercised axes were "unavailable." Two-argument callers are
 * unchanged.
 */
export declare function computeVerdict(
  results: RunResult[],
  registry: Axis[],
  skip?: MatrixSkipContext,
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
