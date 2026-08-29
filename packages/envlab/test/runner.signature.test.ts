/**
 * A1 correctness adversary — signature normalization in runner.ts.
 *
 * The signature is the only mechanism for deciding whether two environments
 * failed the *same* way. Two requirements, both load-bearing:
 *   stability   — two genuinely identical failures must hash identically
 *   sensitivity — two genuinely different failures must not collide
 *
 * A false collision makes distinct failures look like one reproduction; false
 * instability makes one reproduction look like two unrelated events.
 */

import { describe, expect, it } from 'vitest';
import { normalizeSignature } from '../src/runner.js';

const sig = (stderr: string, exitCode: number | null = 1, stdout = '') =>
  normalizeSignature(stdout, stderr, exitCode);

/** [name, textA, textB] — must hash the same. */
const mustBeStable: Array<[string, string, string]> = [
  ['pid in pid=N form', 'child pid=1234 aborted', 'child pid=98765 aborted'],
  ['pid in "process N" form', 'Killed process 4242', 'Killed process 7'],
  ['hex addresses', 'SIGSEGV at 0xdeadbeef', 'SIGSEGV at 0x7ffee3b0'],
  [
    'macOS temp paths',
    'mktemp created /var/folders/c_/abc/T/blindspot-deep.AbCdEf',
    'mktemp created /var/folders/zz/xyz/T/blindspot-deep.ZyXwVu',
  ],
  [
    'home-relative checkout paths',
    'Traceback in /Users/alice/blindspot/corpus/x',
    'Traceback in /Users/bob/work/blindspot/corpus/x',
  ],
  ['durations in ms', 'timed out after 300ms', 'timed out after 12045ms'],
  ['durations in s', 'completed in 1.5s', 'completed in 92.25s'],
  ['ISO timestamps', 'at 2026-08-29T13:04:05.123Z boom', 'at 2024-01-01T00:00:00Z boom'],
  ['whitespace and indentation', 'FAIL:   expected\tB,_,a', 'FAIL: expected B,_,a'],
  ['blank-line padding', 'FAIL: boom\n\n\ntail', 'FAIL: boom\ntail'],
  ['trailing newline', 'FAIL: boom\n', 'FAIL: boom'],
];

describe('signature stability — identical failures must not drift', () => {
  for (const [name, a, b] of mustBeStable) {
    it(`[HOLDS] ${name} is normalized away`, () => {
      expect(sig(a)).toBe(sig(b));
    });
  }

  it('[HOLDS] deterministic across repeated calls', () => {
    const text = 'FAIL: expected C order B,_,a, got _,a,B (LC_ALL=en_US.UTF-8)';
    expect(sig(text)).toBe(sig(text));
    expect(sig(text)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('[HOLDS] the real timeout message is stable across timeout budgets', () => {
    expect(sig('Timeout after 30000ms', null)).toBe(sig('Timeout after 500ms', null));
  });
});

/** [name, textA, textB] — must NOT hash the same. */
const mustBeDistinct: Array<[string, string, string]> = [
  [
    'different assertion values',
    'FAIL: expected C order B,_,a, got _,a,B',
    'FAIL: expected C order B,_,a, got a,B,_',
  ],
  [
    'different failure kinds',
    'FAIL: recursion depth 50 crashed with signal 11 (stack too small)',
    'FAIL: recursion depth 50 exited 3',
  ],
  [
    'different expected/actual dates',
    'FAIL: expected local calendar day 2024-01-01, got 2024-01-02',
    'FAIL: expected local calendar day 2024-01-01, got 2023-12-31',
  ],
  ['different egress countries', 'FAIL: egress country DE != US', 'FAIL: egress country FR != US'],
];

describe('signature sensitivity — different failures must not collide', () => {
  for (const [name, a, b] of mustBeDistinct) {
    it(`[HOLDS] ${name} stay distinct`, () => {
      expect(sig(a)).not.toBe(sig(b));
    });
  }

  it('[HOLDS] exit code participates in the signature', () => {
    expect(sig('boom', 1)).not.toBe(sig('boom', 2));
  });

  it('[HOLDS] a pass signature is not confusable with a failure signature', () => {
    expect(normalizeSignature('', '', 0)).not.toBe(sig('FAIL: boom', 1));
  });

  it('[BUG-A1-12] path:line:col is swallowed whole, so different line numbers collide', () => {
    // The absolute-path pattern ends in \S+, which is greedy up to whitespace, so
    // it eats the `:LINE:COL` suffix (and any trailing quote/paren) along with the
    // path. Two different failure sites in the same file therefore hash the same.
    // Minimal input: a compiler/linter diagnostic at line 3 vs line 99.
    const a = sig('/tmp/a.c:3:5: error: control reaches end of non-void function');
    const b = sig('/tmp/a.c:99:5: error: control reaches end of non-void function');
    expect(a, 'gcc-style diagnostics at different lines produce the same signature').not.toBe(b);
  });

  it('[BUG-A1-12b] Node stack frames at different lines collide', () => {
    const a = sig('TypeError: boom\n    at handler (/Users/x/app/index.js:10:5)');
    const b = sig('TypeError: boom\n    at handler (/Users/x/app/index.js:412:9)');
    expect(a, 'different stack frames in the same file produce the same signature').not.toBe(b);
  });

  it('[BUG-A1-12c] two different missing files collide into one signature', () => {
    const a = sig('ImportError: cannot open shared object /usr/lib/libcrypto.so');
    const b = sig('ImportError: cannot open shared object /usr/lib/libssl.so');
    expect(a, 'two different missing libraries produce the same signature').not.toBe(b);
  });

  it('[NOTE-A1-14] any number followed by a time-like unit is erased, including counts', () => {
    // The duration rule matches \d+\s*(ms|s|sec|seconds|minutes|m), which is broad
    // enough to erase quantities that are the substance of the failure. Recorded
    // rather than ranked: needs a repro whose assertion values end in those units.
    const a = sig('FAIL: replayed 3 s of traffic, checksum mismatch');
    const b = sig('FAIL: replayed 4 s of traffic, checksum mismatch');
    expect(a).toBe(b);
  });
});

describe('signature instability — same failure, different fingerprint', () => {
  it('[NOTE-A1-13] a bare date (no time component) is not normalized', () => {
    // Documented exposure rather than a ranked bug, because both choices lose
    // something. Today: a failure whose text carries only a date (no time)
    // re-fingerprints every midnight, so one reproduction can look like two.
    // Normalizing bare dates would instead collide the timezone-boundary repro,
    // whose entire evidence is a calendar date. Whichever way this is resolved,
    // it should be a deliberate decision recorded next to the regex.
    const a = sig('FAIL: report generated 2026-08-29 differs from expected');
    const b = sig('FAIL: report generated 2026-08-30 differs from expected');
    expect(a).not.toBe(b);
  });

  it('[BUG-A1-23] a bare pid in a shell job-control message is not normalized', () => {
    // This is the message bash prints when the repro faults and bash is still
    // resident, which is every variant carrying a ulimit — i.e. the whole stack
    // axis. The pid changes every run, so one unchanged failure re-fingerprints
    // on every execution. The `pid=N` and `process N` rules do not cover it.
    const a = sig('/bin/bash: line 1: 33744 Segmentation fault: 11 "/tmp/deep"', 139);
    const b = sig('/bin/bash: line 1: 99180 Segmentation fault: 11 "/tmp/deep"', 139);
    expect(a, 'the same crash fingerprints differently on every run').toBe(b);
  });

  it('[BUG-A1-23b] bare pids in common runtime messages are not normalized', () => {
    const pairs: Array<[string, string]> = [
      ['Killed: 9 (child 4821)', 'Killed: 9 (child 90312)'],
      ['python3[4821]: recursion limit exceeded', 'python3[90312]: recursion limit exceeded'],
      ['worker 4821 exited abnormally', 'worker 90312 exited abnormally'],
    ];
    const unstable = pairs.filter(([a, b]) => sig(a) !== sig(b));
    expect(
      unstable.map(([a]) => a),
      'these carry a raw pid into the fingerprint, so identical failures look different',
    ).toEqual([]);
  });

  it('[BUG-A1-13b] container and CI checkout paths are not normalized', () => {
    // The path rule allowlists /Users|/home|/tmp|/var|/private|/opt|/usr only.
    // Every common CI and container root is missing, so the same failure produces
    // a different signature on a developer laptop and in CI.
    const roots = [
      ['/app/src/index.js', '/app/other/index.js'],
      ['/github/workspace/pkg/a.py', '/github/workspace/pkg2/a.py'],
      ['/workspace/repo/a.py', '/workspace/repo2/a.py'],
      ['/builds/org/proj/a.py', '/builds/org/proj2/a.py'],
      ['/root/.cache/x/a.py', '/root/.cache/y/a.py'],
      ['/data/checkout-1/a.py', '/data/checkout-2/a.py'],
    ];
    const unnormalized = roots.filter(
      ([a, b]) => sig(`ZeroDivisionError raised from ${a}`) !== sig(`ZeroDivisionError raised from ${b}`),
    );
    expect(
      unnormalized.map(([a]) => a),
      'these roots survive normalization, so the fingerprint depends on where the repo is checked out',
    ).toEqual([]);
  });

});
