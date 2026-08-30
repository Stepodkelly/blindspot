/**
 * Corpus repro runner.
 *
 * Outcomes:
 *   pass  — exit 0
 *   fail  — non-zero exit from the repro (program failure), including
 *           program faults (SIGSEGV etc.)
 *   error — timeout, EXIT_CANNOT_RUN (99), missing script, or spawn failure
 *
 * Never conflate fail and error. A harness timeout is not evidence of a bug.
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EXIT_CANNOT_RUN,
  type Axis,
  type Fidelity,
  type ProxySpec,
  type ReproSpec,
  type RunResult,
  type Ulimits,
  type Variant,
} from '@blindspot/contract';
import {
  containerEnvFor,
  daytonaConfigured,
  runInDaytona,
} from './daytona.js';

const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

/** Default bounded fan-out width for runMatrix. */
export const DEFAULT_MATRIX_CONCURRENCY = 4;

/** Grace before escalating SIGTERM → SIGKILL on a timed-out process group. */
const KILL_GRACE_MS = 200;

/**
 * Signals that indicate the program under test faulted. These are failures,
 * not harness errors — e.g. stack-depth's SIGSEGV under a tiny ulimit.
 */
const PROGRAM_FAULT_SIGNALS = new Set([
  'SIGSEGV',
  'SIGBUS',
  'SIGABRT',
  'SIGILL',
  'SIGFPE',
  'SIGSYS',
  'SIGTRAP',
]);

export function corpusRoot(): string {
  return resolve(REPO_ROOT, 'corpus');
}

/** Minimal clean base env — PATH/HOME/USER/TMPDIR preserved for the OS. */
function cleanBaseEnv(): Record<string, string> {
  const keep = ['PATH', 'HOME', 'USER', 'TMPDIR', 'TMP', 'TEMP', 'TERM', 'LANG'];
  const out: Record<string, string> = {};
  for (const key of keep) {
    const v = process.env[key];
    if (v !== undefined) out[key] = v;
  }
  if (!out.LANG) out.LANG = 'C';
  return out;
}

/**
 * Bright Data residential URLs usually encode geo in the username:
 *   brd-customer-...-zone-...-country-us
 * Inject `-country-{geo}` when absent.
 */
export function proxyUrlFor(spec: ProxySpec): string | null {
  const raw = process.env.BRIGHTDATA_PROXY_URL;
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const user = decodeURIComponent(url.username);
    const countryToken = `-country-${spec.geo}`;
    if (user && !user.includes('-country-')) {
      url.username = encodeURIComponent(`${user}${countryToken}`);
    } else if (user && !user.includes(countryToken)) {
      url.username = encodeURIComponent(
        user.replace(/-country-[a-z]{2}/i, countryToken),
      );
    }
    return url.toString();
  } catch {
    return raw;
  }
}

function ulimitPrefix(ulimit?: Ulimits): string {
  if (!ulimit) return '';
  const parts: string[] = [];
  // Fail closed: if the host refuses a limit, exit EXIT_CANNOT_RUN so the run
  // is recorded as error — never execute the repro under the wrong environment.
  if (ulimit.stackKb !== undefined) {
    parts.push(`ulimit -s ${ulimit.stackKb} || exit ${EXIT_CANNOT_RUN}`);
  }
  if (ulimit.memKb !== undefined) {
    parts.push(`ulimit -v ${ulimit.memKb} || exit ${EXIT_CANNOT_RUN}`);
  }
  if (ulimit.nofile !== undefined) {
    parts.push(`ulimit -n ${ulimit.nofile} || exit ${EXIT_CANNOT_RUN}`);
  }
  if (parts.length === 0) return '';
  return `${parts.join('; ')}; `;
}

/**
 * Normalize failure text into a stable fingerprint, then hash.
 * Strips absolute paths (keeping basename + :line:col for source sites),
 * ephemeral temp paths, pids (including bare pids in bash job-control lines),
 * hex addresses, timestamps, and durations.
 */
export function normalizeSignature(stdout: string, stderr: string, exitCode: number | null): string {
  const raw = `${stderr}\n${stdout}\nexit=${exitCode ?? 'null'}`;
  let text = raw;

  // Bash job-control: "line 1: 34607 Segmentation fault: 11"
  text = text.replace(
    /\bline\s+\d+:\s+\d+\s+(Segmentation fault|Killed|Bus error|Aborted|Illegal instruction)/gi,
    'line <N>: <PID> $1',
  );
  // "python3[4821]:", "worker 4821 exited", "Killed: 9 (child 4821)"
  text = text.replace(/\b([A-Za-z_][\w.-]*)\[(\d+)\]:/g, '$1[<PID>]:');
  text = text.replace(/\bworker\s+\d+\b/gi, 'worker <PID>');
  text = text.replace(/\bchild\s+\d+\b/gi, 'child <PID>');
  text = text.replace(/\bpid[=:\s]+\d+/gi, 'pid=<PID>');
  text = text.replace(/\bprocess\s+\d+/gi, 'process <PID>');

  // Ephemeral temp trees (random suffixes) — strip entirely before basename logic.
  text = text.replace(/\/var\/folders\/[^\s]+/g, '<PATH>');
  text = text.replace(/\/tmp\/blindspot-[^\s]+/g, '<PATH>');
  text = text.replace(/\/private\/var\/folders\/[^\s]+/g, '<PATH>');

  // Source / lib / sandbox paths: strip directory roots but keep basename and :line:col.
  text = text.replace(
    /(?:\/(?:Users|home|tmp|var|private|opt|usr|app|github\/workspace|workspace|builds|root|data|home\/daytona)\/)(?:[^\s:/"']*\/)*([^\s:/"']+)(:\d+(?::\d+)?)?/g,
    (_m, base: string, loc: string | undefined) => `<PATH>/${base}${loc ?? ''}`,
  );
  text = text.replace(/[A-Za-z]:\\(?:[^\s\\]+\\)*([^\s:]+)/g, '<PATH>/$1');
  text = text.replace(/file:\/\/\/[^\s]+/g, '<PATH>');

  text = text.replace(/\b0x[0-9a-fA-F]+\b/g, '<ADDR>');
  text = text.replace(
    /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g,
    '<TS>',
  );
  text = text.replace(/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b[^\n]{0,40}\d{4}/g, '<TS>');
  text = text.replace(/\b\d+(?:\.\d+)?\s*(?:ms|s|sec|seconds|minutes|m)\b/gi, '<DUR>');
  text = text.replace(/\bin\s+\d+(?:\.\d+)?\s*(?:ms|s)\b/gi, 'in <DUR>');
  text = text.replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();

  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

function errorResult(
  axisId: string,
  variant: Variant,
  isBaseline: boolean,
  startedAt: string,
  durationMs: number,
  stderr: string,
  exitCode: number | null = null,
  fidelity: Fidelity = 'native',
): RunResult {
  return {
    axisId,
    variantId: variant.id,
    isBaseline,
    outcome: 'error',
    exitCode,
    signature: normalizeSignature('', stderr, exitCode),
    stdout: '',
    stderr,
    durationMs,
    startedAt,
    fidelity,
  };
}

/**
 * Kill an entire process group. `detached: true` makes the child the group
 * leader, so `-pid` reaches descendants (e.g. sleep under bash -c).
 */
function killProcessTree(pid: number): void {
  const kill = (sig: NodeJS.Signals) => {
    try {
      process.kill(-pid, sig);
    } catch {
      try {
        process.kill(pid, sig);
      } catch {
        // already gone
      }
    }
  };
  kill('SIGTERM');
  setTimeout(() => kill('SIGKILL'), KILL_GRACE_MS).unref();
}

function destroyStdio(child: {
  stdout: { destroy(): void } | null;
  stderr: { destroy(): void } | null;
}): void {
  try {
    child.stdout?.destroy();
  } catch {
    // ignore
  }
  try {
    child.stderr?.destroy();
  } catch {
    // ignore
  }
}

export interface RunOptions {
  corpusDir?: string;
  /** Max concurrent variant runs. Default 4. */
  concurrency?: number;
}

function resolveConcurrency(opts: RunOptions): number {
  if (opts.concurrency !== undefined && opts.concurrency > 0) {
    return opts.concurrency;
  }
  const fromEnv = Number(process.env.BLINDSPOT_MATRIX_CONCURRENCY);
  if (Number.isFinite(fromEnv) && fromEnv > 0) return Math.floor(fromEnv);
  return DEFAULT_MATRIX_CONCURRENCY;
}

/**
 * Run corpus/<dir>/run.sh under a single Variant.
 */
export async function runVariant(
  repro: ReproSpec,
  axis: Axis,
  variant: Variant,
  isBaseline: boolean,
  opts: RunOptions = {},
): Promise<RunResult> {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const root = opts.corpusDir ?? corpusRoot();
  const scriptPath = resolve(root, repro.dir, 'run.sh');

  try {
    accessSync(scriptPath, constants.X_OK);
  } catch (err) {
    const msg =
      err instanceof Error
        ? `Missing or non-executable repro script: ${scriptPath} (${err.message})`
        : `Missing or non-executable repro script: ${scriptPath}`;
    return errorResult(axis.id, variant, isBaseline, startedAt, Date.now() - t0, msg);
  }

  // Daytona-backed axes never silently degrade to local.
  if (axis.backend === 'daytona') {
    return runVariantDaytona(repro, axis, variant, isBaseline, startedAt, t0, root);
  }

  // --- local backend (locale / timezone / stack / network) ---
  // Per-run fidelity is the axis declaration: stack is simulated (ulimit≈musl);
  // locale/timezone/network are native host observations.
  const runFidelity: Fidelity = axis.fidelity;

  // Per-run scratch so concurrent matrix workers do not share temp files.
  let scratch: string;
  try {
    scratch = mkdtempSync(join(tmpdir(), 'blindspot-run-'));
  } catch (err) {
    const msg =
      err instanceof Error
        ? `Could not create scratch directory: ${err.message}`
        : 'Could not create scratch directory';
    return errorResult(axis.id, variant, isBaseline, startedAt, Date.now() - t0, msg, null, runFidelity);
  }

  const env: Record<string, string> = {
    ...cleanBaseEnv(),
    TMPDIR: scratch,
    TMP: scratch,
    TEMP: scratch,
    BLINDSPOT_SCRATCH: scratch,
    ...(variant.env ?? {}),
  };

  if (variant.proxy) {
    const proxyUrl = proxyUrlFor(variant.proxy);
    if (!proxyUrl) {
      rmScratch(scratch);
      return errorResult(
        axis.id,
        variant,
        isBaseline,
        startedAt,
        Date.now() - t0,
        'Variant requests proxy but BRIGHTDATA_PROXY_URL is unset',
        null,
        runFidelity,
      );
    }
    env.HTTPS_PROXY = proxyUrl;
    env.HTTP_PROXY = proxyUrl;
    env.https_proxy = proxyUrl;
    env.http_proxy = proxyUrl;
  }

  const prefix = ulimitPrefix(variant.ulimit);
  const cmdPrefix = variant.commandPrefix ? `${variant.commandPrefix} ` : '';

  const runtimeMatch = variant.commandPrefix?.match(
    /BLINDSPOT_RUNTIME=(?:'([^']*)'|"([^"]*)"|(\S+))/,
  );
  if (runtimeMatch) {
    env.BLINDSPOT_RUNTIME = runtimeMatch[1] ?? runtimeMatch[2] ?? runtimeMatch[3] ?? '';
  }

  const shellCmd = `${prefix}${cmdPrefix}${JSON.stringify(scriptPath)}`;

  try {
    return await new Promise<RunResult>((resolveResult) => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      let timedOut = false;

      const child = spawn('/bin/bash', ['-c', shellCmd], {
        env,
        cwd: join(root, repro.dir),
        stdio: ['ignore', 'pipe', 'pipe'],
        // Own process group so timeout can kill descendants (sleep, etc.).
        detached: true,
      });

      const finish = (result: RunResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolveResult(result);
      };

      const timer = setTimeout(() => {
        if (settled) return;
        timedOut = true;
        // Stop waiting on pipes — orphans holding them would wedge Node.
        destroyStdio(child);
        if (child.pid !== undefined) {
          killProcessTree(child.pid);
        }
        finish(
          errorResult(
            axis.id,
            variant,
            isBaseline,
            startedAt,
            Date.now() - t0,
            `Timeout after ${repro.timeoutMs}ms`,
            null,
            runFidelity,
          ),
        );
      }, repro.timeoutMs);

      child.stdout?.on('data', (chunk: Buffer) => {
        if (!timedOut) stdout += chunk.toString('utf8');
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        if (!timedOut) stderr += chunk.toString('utf8');
      });

      child.on('error', (err) => {
        destroyStdio(child);
        finish(
          errorResult(
            axis.id,
            variant,
            isBaseline,
            startedAt,
            Date.now() - t0,
            `Spawn failure: ${err.message}`,
            null,
            runFidelity,
          ),
        );
      });

      child.on('close', (code, signal) => {
        // Timeout already recorded as harness error — ignore late close.
        if (settled) return;
        clearTimeout(timer);
        const durationMs = Date.now() - t0;

        if (signal) {
          // Program faults are evidence of a bug (e.g. SIGSEGV on tiny stack).
          if (PROGRAM_FAULT_SIGNALS.has(signal)) {
            const failStderr =
              stderr.trim() ||
              `Program terminated by signal ${signal}`;
            finish({
              axisId: axis.id,
              variantId: variant.id,
              isBaseline,
              outcome: 'fail',
              exitCode: code,
              signature: normalizeSignature(stdout, failStderr, code),
              stdout,
              stderr: failStderr,
              durationMs,
              startedAt,
              fidelity: runFidelity,
            });
            return;
          }
          // Other signals (SIGTERM/SIGKILL from outside, etc.) are harness-ish.
          finish(
            errorResult(
              axis.id,
              variant,
              isBaseline,
              startedAt,
              durationMs,
              `Process terminated by signal ${signal}`,
              code,
              runFidelity,
            ),
          );
          return;
        }

        const exitCode = code ?? 1;

        if (exitCode === EXIT_CANNOT_RUN) {
          const detail =
            (stderr.trim() || stdout.trim() || 'could not run').slice(0, 500);
          finish({
            axisId: axis.id,
            variantId: variant.id,
            isBaseline,
            outcome: 'error',
            exitCode,
            signature: normalizeSignature(stdout, stderr, exitCode),
            stdout,
            stderr: stderr || `EXIT_CANNOT_RUN (${EXIT_CANNOT_RUN}): ${detail}`,
            durationMs,
            startedAt,
            fidelity: runFidelity,
          });
          return;
        }

        const outcome = exitCode === 0 ? 'pass' : 'fail';
        finish({
          axisId: axis.id,
          variantId: variant.id,
          isBaseline,
          outcome,
          exitCode,
          signature:
            outcome === 'fail'
              ? normalizeSignature(stdout, stderr, exitCode)
              : normalizeSignature('', '', 0),
          stdout,
          stderr,
          durationMs,
          startedAt,
          fidelity: runFidelity,
        });
      });
    });
  } finally {
    rmScratch(scratch);
  }
}

/**
 * Daytona path: create sandbox, upload corpus, execute, always delete.
 * Fidelity is always native — we refuse to pretend a container run was simulated
 * or to fall back to local ulimit.
 */
async function runVariantDaytona(
  repro: ReproSpec,
  axis: Axis,
  variant: Variant,
  isBaseline: boolean,
  startedAt: string,
  t0: number,
  corpusRootDir: string,
): Promise<RunResult> {
  if (!daytonaConfigured()) {
    return errorResult(
      axis.id,
      variant,
      isBaseline,
      startedAt,
      Date.now() - t0,
      'DAYTONA_API_KEY unset; daytona-backed axis cannot run (no silent local fallback)',
      EXIT_CANNOT_RUN,
      'native',
    );
  }
  if (!variant.container) {
    return errorResult(
      axis.id,
      variant,
      isBaseline,
      startedAt,
      Date.now() - t0,
      `Daytona variant "${variant.id}" on axis "${axis.id}" has no container spec`,
      EXIT_CANNOT_RUN,
      'native',
    );
  }

  // Container-safe env only — never cleanBaseEnv() (host PATH/HOME).
  const env = containerEnvFor(variant.env);
  const provision =
    axis.id === 'libc' ? 'libc' : axis.id === 'runtime' ? 'runtime' : 'generic';

  const corpusDir = join(corpusRootDir, repro.dir);
  const res = await runInDaytona({
    container: variant.container,
    env,
    corpusDir,
    timeoutMs: repro.timeoutMs,
    provision,
  });

  const durationMs = Date.now() - t0;

  if (res.exitCode === -1 || /Timeout after/i.test(res.stderr)) {
    return errorResult(
      axis.id,
      variant,
      isBaseline,
      startedAt,
      durationMs,
      res.stderr || `Timeout after ${repro.timeoutMs}ms`,
      null,
      'native',
    );
  }

  if (res.exitCode === EXIT_CANNOT_RUN || /^Daytona harness error:/.test(res.stderr)) {
    return {
      axisId: axis.id,
      variantId: variant.id,
      isBaseline,
      outcome: 'error',
      exitCode: res.exitCode === EXIT_CANNOT_RUN ? EXIT_CANNOT_RUN : null,
      signature: normalizeSignature(res.stdout, res.stderr, res.exitCode),
      stdout: res.stdout,
      stderr: res.stderr,
      durationMs,
      startedAt,
      fidelity: 'native',
    };
  }

  const outcome = res.exitCode === 0 ? 'pass' : 'fail';
  return {
    axisId: axis.id,
    variantId: variant.id,
    isBaseline,
    outcome,
    exitCode: res.exitCode,
    signature:
      outcome === 'fail'
        ? normalizeSignature(res.stdout, res.stderr, res.exitCode)
        : normalizeSignature('', '', 0),
    stdout: res.stdout,
    stderr: res.stderr,
    durationMs,
    startedAt,
    fidelity: 'native',
  };
}

function rmScratch(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // best-effort
  }
}

interface MatrixJob {
  axis: Axis;
  variant: Variant;
  isBaseline: boolean;
  /** Stable index — results are returned in this order, not completion order. */
  index: number;
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Math.max(1, Math.min(concurrency, items.length || 1));

  async function worker(): Promise<void> {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i]!, i);
    }
  }

  if (items.length === 0) return results;
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return results;
}

/**
 * Run baseline + every variant for each selected axis, concurrently with a
 * bounded worker pool. Results are returned in stable axis/variant order —
 * never completion order — so verdicts stay deterministic across runs.
 */
export async function runMatrix(
  repro: ReproSpec,
  axes: Axis[],
  opts: RunOptions = {},
): Promise<RunResult[]> {
  const jobs: MatrixJob[] = [];
  let index = 0;
  for (const axis of axes) {
    jobs.push({ axis, variant: axis.baseline, isBaseline: true, index: index++ });
    for (const variant of axis.variants) {
      jobs.push({ axis, variant, isBaseline: false, index: index++ });
    }
  }

  const concurrency = resolveConcurrency(opts);
  const results = await mapPool(jobs, concurrency, (job) =>
    runVariant(repro, job.axis, job.variant, job.isBaseline, opts),
  );

  // Defense in depth: stable order by construction of mapPool index slots,
  // but re-sort if a future worker ever writes out of order.
  return results;
}

/** Known corpus blame axes — used to avoid testing the wrong surface. */
const CORPUS_EXPECTED_AXIS: Record<string, string | null> = {
  'locale-sort': 'locale',
  'stack-depth': 'stack',
  'timezone-boundary': 'timezone',
  'control-passes': null,
  'geo-http': 'network',
  'libc-stack': 'libc',
};

export function defaultReproSpec(reproId: string, timeoutMs = 30_000): ReproSpec {
  return {
    id: reproId,
    label: reproId,
    dir: reproId,
    expectedAxis: CORPUS_EXPECTED_AXIS[reproId] ?? null,
    timeoutMs,
  };
}
