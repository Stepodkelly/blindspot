/**
 * A1 correctness adversary — outcome classification in runner.ts.
 *
 * Corpus convention: exit 0 = pass, non-zero = fail, EXIT_CANNOT_RUN (99) = error.
 * Rule 4: a harness error is not a program failure, and a program failure must
 * never be downgraded to a harness error either — under-reporting a real
 * reproduction is the worst error this product can make.
 *
 * Fixtures are generated into a throwaway dir under this test folder, so nothing
 * here depends on corpus/ (owned by B4) being in any particular state.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXIT_CANNOT_RUN, type Axis, type Outcome, type Variant } from '@blindspot/contract';
import { runMatrix, runVariant } from '../src/runner.js';
import { mkRepro } from './helpers.js';

const HERE = dirname(fileURLToPath(import.meta.url));
let fixtureRoot: string;

const PLAIN_AXIS: Axis = {
  id: 'probe',
  label: 'probe',
  description: 'fixture axis for classification tests',
  fidelity: 'native',
  baseline: { id: 'plain', label: 'plain' },
  variants: [],
  exercised: true,
};

const PLAIN: Variant = { id: 'plain', label: 'plain' };
/** Same variant plus a ulimit, which makes the runner prepend a shell fragment. */
const WITH_ULIMIT: Variant = { id: 'ulimited', label: 'ulimited', ulimit: { stackKb: 4096 } };

function fixture(name: string, body: string, mode = 0o755): string {
  const dir = join(fixtureRoot, name);
  mkdirSync(dir, { recursive: true });
  const script = join(dir, 'run.sh');
  writeFileSync(script, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(script, mode);
  return name;
}

function run(dir: string, variant: Variant = PLAIN, timeoutMs = 10_000) {
  return runVariant(mkRepro(dir, timeoutMs), PLAIN_AXIS, variant, true, {
    corpusDir: fixtureRoot,
  });
}

beforeAll(() => {
  fixtureRoot = mkdtempSync(join(HERE, '.fixtures-'));

  fixture('exit0', 'echo hello\nexit 0');
  fixture('exit0-with-stderr', 'echo noise >&2\necho ok\nexit 0');
  fixture('exit1', 'echo "FAIL: boom" >&2\nexit 1');
  fixture('exit2', 'exit 2');
  fixture('exit99', 'echo "ERROR: python3 not found" >&2\nexit 99');
  fixture('exit99-silent', 'exit 99');
  fixture('exit126', 'exit 126');
  fixture('exit127', 'exit 127');
  fixture('exit139', 'echo "FAIL: crashed with signal 11" >&2\nexit 139');
  fixture('exit255', 'exit 255');
  fixture('hang', 'sleep 2\nexit 0');
  fixture('nonexec', 'exit 0', 0o644);
  fixture('segv', 'kill -SEGV $$');
  fixture('sigterm', 'kill -TERM $$');
  fixture('echo-locale', 'echo "LC_ALL=${LC_ALL:-unset} TZ=${TZ:-unset}"\nexit 0');
  fixture('report-stack', 'echo "stack=$(ulimit -s)"\nexit 0');
  mkdirSync(join(fixtureRoot, 'no-script'), { recursive: true });
});

afterAll(() => {
  if (fixtureRoot) rmSync(fixtureRoot, { recursive: true, force: true });
});

describe('exit code → Outcome mapping', () => {
  const cases: Array<[string, string, Outcome, number | null]> = [
    ['exit 0 is a pass', 'exit0', 'pass', 0],
    ['exit 0 with stderr noise is still a pass', 'exit0-with-stderr', 'pass', 0],
    ['exit 1 is a program failure', 'exit1', 'fail', 1],
    ['exit 2 is a program failure', 'exit2', 'fail', 2],
    ['exit 126 is a program failure', 'exit126', 'fail', 126],
    ['exit 127 is a program failure', 'exit127', 'fail', 127],
    ['exit 139 (128+SIGSEGV, shell-reported) is a program failure', 'exit139', 'fail', 139],
    ['exit 255 is a program failure', 'exit255', 'fail', 255],
    [`exit ${EXIT_CANNOT_RUN} is a harness error, never a failure`, 'exit99', 'error', 99],
    [`exit ${EXIT_CANNOT_RUN} with no output is still a harness error`, 'exit99-silent', 'error', 99],
  ];

  for (const [name, dir, outcome, exitCode] of cases) {
    it(`[HOLDS] ${name}`, async () => {
      const r = await run(dir);
      expect(r.outcome).toBe(outcome);
      expect(r.exitCode).toBe(exitCode);
    });
  }

  it('[HOLDS] a silent exit 99 still carries a human-readable harness reason', async () => {
    const r = await run('exit99-silent');
    expect(r.outcome).toBe('error');
    expect(r.stderr).toMatch(/EXIT_CANNOT_RUN|could not run/i);
  });

  it('[HOLDS] a failing run carries its stderr as evidence', async () => {
    const r = await run('exit1');
    expect(r.stderr).toContain('FAIL: boom');
    expect(r.signature).toMatch(/^[0-9a-f]{16}$/);
  });

  it('[HOLDS] no exit code is ever silently promoted to pass', async () => {
    for (const dir of ['exit1', 'exit2', 'exit99', 'exit126', 'exit127', 'exit139', 'exit255']) {
      const r = await run(dir);
      expect(r.outcome, `${dir} was classified pass`).not.toBe('pass');
    }
  });
});

describe('harness failures are errors, not failures', () => {
  it('[HOLDS] a missing run.sh is an error', async () => {
    const r = await run('no-script');
    expect(r.outcome).toBe('error');
    expect(r.stderr).toMatch(/missing or non-executable/i);
  });

  it('[HOLDS] a non-existent corpus dir is an error', async () => {
    const r = await run('does-not-exist-at-all');
    expect(r.outcome).toBe('error');
  });

  it('[HOLDS] a non-executable run.sh is an error', async () => {
    const r = await run('nonexec');
    expect(r.outcome).toBe('error');
    expect(r.exitCode).toBeNull();
  });

  it('[HOLDS] a timeout is an error, not a failure', async () => {
    const r = await run('hang', PLAIN, 300);
    expect(r.outcome).toBe('error');
    expect(r.stderr).toMatch(/timeout/i);
    expect(r.exitCode).toBeNull();
  });

  it('[HOLDS] a proxy variant with no BRIGHTDATA_PROXY_URL is an error, not a failure', async () => {
    vi.stubEnv('BRIGHTDATA_PROXY_URL', '');
    try {
      const r = await run('exit0', {
        id: 'proxy-de',
        label: 'proxy DE',
        proxy: { provider: 'brightdata', type: 'residential', geo: 'de' },
      });
      expect(r.outcome).toBe('error');
      expect(r.stderr).toMatch(/BRIGHTDATA_PROXY_URL/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('[HOLDS] host locale/timezone do not leak into a run that did not declare them', async () => {
    // If host env leaked in, two axes' baselines would silently differ and
    // attribution would stop being deductive.
    vi.stubEnv('LC_ALL', 'tr_TR.UTF-8');
    vi.stubEnv('TZ', 'Asia/Tokyo');
    try {
      const r = await run('echo-locale');
      expect(r.stdout.trim()).toBe('LC_ALL=unset TZ=unset');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('signal deaths', () => {
  it('[HOLDS] a SIGSEGV death is a program failure, not a harness error', async () => {
    // Regression lock. In the revision I first audited, the `if (signal)` branch
    // sent every signal death to errorResult, so a genuine segfault (the flagship
    // stack-depth crash, any run.sh that execs its payload, an OOM kill under the
    // memory axis) was deleted from the evidence set and the matrix reported
    // not_proven — the under-reporting the contract calls the worst error this
    // product can make. PROGRAM_FAULT_SIGNALS now fixes this. Keep this test.
    const r = await run('segv');
    expect(
      r.outcome,
      `segfault classified as "${r.outcome}" (${r.stderr.trim()}) — a crash is a program failure`,
    ).toBe('fail');
  });

  it('[HOLDS] the same crash is classified identically whatever the variant shape', async () => {
    // The runner builds `<ulimit prefix><commandPrefix>"<script>"` for `bash -c`.
    // With no prefix bash execs the script, so the faulting process is the direct
    // child and close() reports signal=SIGSEGV. With a ulimit prefix bash stays
    // resident and reports exit 139 instead. Both must classify as fail.
    const plain = await run('segv', PLAIN);
    const ulimited = await run('segv', WITH_ULIMIT);
    expect(
      plain.outcome,
      `same crash: plain variant -> "${plain.outcome}" (exit ${plain.exitCode}), ulimit variant -> "${ulimited.outcome}" (exit ${ulimited.exitCode})`,
    ).toBe(ulimited.outcome);
    expect(plain.outcome).toBe('fail');
  });

  it('[HOLDS] raw signal death and shell-reported signal death agree', async () => {
    const viaShell = await run('exit139');
    const viaSignal = await run('segv');
    expect(viaShell.outcome).toBe('fail');
    expect(viaSignal.outcome).toBe(viaShell.outcome);
  });

  it('[BUG-A1-23] two runs of the IDENTICAL crash produce different signatures', async () => {
    // Same fixture, same variant, same crash, twice. When a shell stays resident
    // it prints its own job-control line:
    //   /bin/bash: line 1: 33744 Segmentation fault: 11 "<path>"
    // normalizeSignature strips `pid=N` and `process N`, but not a bare pid in
    // this position, so the fingerprint changes on every single run. The signature
    // exists precisely to decide whether two environments failed the *same* way,
    // and here it cannot even recognize one environment failing the same way twice.
    const a = await run('segv', WITH_ULIMIT);
    const b = await run('segv', WITH_ULIMIT);
    expect(a.outcome).toBe('fail');
    expect(
      a.signature,
      `identical crash, different fingerprints (${a.signature} vs ${b.signature}); stderr was ${JSON.stringify(a.stderr.trim().slice(0, 120))}`,
    ).toBe(b.signature);
  });

  it('[NOTE-A1-15d] SIGTERM is classified as a harness error', async () => {
    // Recorded, not asserted as a bug: an external SIGTERM genuinely is a harness
    // event. Documents that the signal branch is not signal-aware — it treats
    // SIGSEGV/SIGBUS/SIGABRT/SIGFPE (program faults) identically to
    // SIGTERM/SIGKILL/SIGHUP (harness or operator events).
    const r = await run('sigterm');
    expect(r.outcome).toBe('error');
    expect(r.stderr).toMatch(/signal/i);
  });
});

describe('did the declared axis override actually take effect?', () => {
  it('[HOLDS] an applicable ulimit really is applied to the child', async () => {
    const r = await run('report-stack', { id: 'small', label: 'small', ulimit: { stackKb: 512 } });
    expect(r.outcome).toBe('pass');
    expect(r.stdout.trim()).toBe('stack=512');
  });

  it('[BUG-A1-25] a ulimit the host refuses is silently ignored and the run still counts', async () => {
    // Minimal input: a variant asking for a limit the host cannot grant — an
    // absurd `ulimit -n`, or `ulimit -v` on macOS where virtual memory limits are
    // not settable at all (the declared `memory` axis).
    // ulimitPrefix emits `ulimit -n N; "<script>"` with no `||`, and bash prints
    // "cannot modify limit" to stderr and carries on. The repro then runs in the
    // *baseline* environment while being recorded as the variant, with outcome
    // pass/fail like any other run. The matrix reports that it exercised the axis
    // and found nothing, when in fact the override never applied. That is a
    // harness failure manufacturing coverage, and coverage is this product's
    // headline output.
    const r = await run('report-stack', {
      id: 'absurd',
      label: 'absurd',
      ulimit: { nofile: 10_000_000, stackKb: 999_999_999 },
    });
    expect(
      r.outcome,
      `the declared limits were rejected by the host (${JSON.stringify(r.stderr.trim().slice(0, 160))}) yet the run was recorded as "${r.outcome}"`,
    ).toBe('error');
  });

  it('[BUG-A1-24] an unusable temp dir throws instead of producing an error result', async () => {
    // Minimal input: TMPDIR pointing at a path that does not exist. runVariant
    // calls mkdtempSync(join(tmpdir(), ...)) outside the try/catch that produces
    // error results, so a harness failure escapes as a rejected promise. runMatrix
    // has no catch either, so the entire matrix aborts and the user gets a stack
    // trace instead of a report of error outcomes. Rule 4 requires a harness
    // failure to be represented as `error`, not as an exception.
    vi.stubEnv('TMPDIR', join(fixtureRoot, 'no-such-tmp-dir'));
    try {
      const r = await run('exit0');
      expect(r.outcome).toBe('error');
      expect(r.stderr.length).toBeGreaterThan(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('runMatrix determinism', () => {
  it('[HOLDS] concurrency does not change the order or content of results', async () => {
    const axes: Axis[] = [
      {
        ...PLAIN_AXIS,
        id: 'axis-a',
        baseline: { id: 'a-base', label: 'a-base' },
        variants: [
          { id: 'a-v1', label: 'a-v1', env: { BLINDSPOT_X: '1' } },
          { id: 'a-v2', label: 'a-v2', env: { BLINDSPOT_X: '2' } },
        ],
      },
      {
        ...PLAIN_AXIS,
        id: 'axis-b',
        baseline: { id: 'b-base', label: 'b-base' },
        variants: [{ id: 'b-v1', label: 'b-v1', env: { BLINDSPOT_X: '3' } }],
      },
    ];
    const serial = await runMatrix(mkRepro('exit0'), axes, {
      corpusDir: fixtureRoot,
      concurrency: 1,
    });
    const parallel = await runMatrix(mkRepro('exit0'), axes, {
      corpusDir: fixtureRoot,
      concurrency: 4,
    });
    const shape = (rs: typeof serial) =>
      rs.map((r) => `${r.axisId}/${r.variantId}/${r.isBaseline}/${r.outcome}`);
    expect(shape(serial)).toEqual([
      'axis-a/a-base/true/pass',
      'axis-a/a-v1/false/pass',
      'axis-a/a-v2/false/pass',
      'axis-b/b-base/true/pass',
      'axis-b/b-v1/false/pass',
    ]);
    expect(shape(parallel)).toEqual(shape(serial));
  });

  it('[HOLDS] an empty axis list produces no results, never a fabricated one', async () => {
    const results = await runMatrix(mkRepro('exit0'), [], { corpusDir: fixtureRoot });
    expect(results).toEqual([]);
  });
});

describe('result shape', () => {
  it('[HOLDS] every result echoes the axis, variant and baseline flag it was asked for', async () => {
    for (const dir of ['exit0', 'exit1', 'exit99', 'no-script', 'nonexec']) {
      const r = await run(dir);
      expect(r.axisId).toBe('probe');
      expect(r.variantId).toBe('plain');
      expect(r.isBaseline).toBe(true);
      expect(r.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(r.durationMs).toBeGreaterThanOrEqual(0);
      expect(typeof r.signature).toBe('string');
      expect(r.signature.length).toBeGreaterThan(0);
    }
  });

  it('[NOTE-A1-16] a timeout discards the output collected before the kill', async () => {
    // Recorded: the repro printed evidence before it hung, and errorResult()
    // hardcodes stdout: ''. Not an honesty violation, but it removes the only
    // diagnostic a user has for a hanging repro.
    fixture('hang-loud', 'echo "progress marker"\nsleep 2\nexit 0');
    const r = await run('hang-loud', PLAIN, 400);
    expect(r.outcome).toBe('error');
    expect(r.stdout).toBe('');
  });
});
