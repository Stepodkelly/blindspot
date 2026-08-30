import type {
  Axis,
  ReproBrief,
  RunResult,
  UntestedAxis,
  Verdict,
} from '@blindspot/contract';

/** One self-contained demo case covering a full extract → matrix → verdict path. */
export interface FixtureCase {
  id: string;
  /** URL the intake form matches against. */
  sourceUrl: string;
  summary: string;
  brief: ReproBrief;
  scraperYaml: string;
  repairHistory: string[];
  axes: Axis[];
  results: RunResult[];
  verdict: Verdict;
  postTargetRef: string;
}

const untestedTimezone: UntestedAxis = {
  id: 'timezone',
  label: 'Timezone',
  reason: 'Declared in registry but not exercised for this run.',
};

const untestedFilesystem: UntestedAxis = {
  id: 'filesystem',
  label: 'Filesystem case',
  reason: 'No corpus runner for case-insensitive volumes yet.',
};

const untestedProxy: UntestedAxis = {
  id: 'proxy_geo',
  label: 'Proxy geography',
  reason: 'Residential proxy pool not provisioned in this session.',
};

function axisLocale(exercised: boolean): Axis {
  return {
    id: 'locale',
    label: 'Locale',
    description:
      'Collation, encoding, and message catalogues diverge across locales; sort order and parser assumptions fail quietly.',
    fidelity: 'native',
    exercised,
    baseline: {
      id: 'C',
      label: 'C',
      env: { LANG: 'C', LC_ALL: 'C' },
    },
    variants: [
      {
        id: 'en_US.UTF-8',
        label: 'en_US.UTF-8',
        env: { LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' },
      },
      {
        id: 'tr_TR.UTF-8',
        label: 'tr_TR.UTF-8',
        env: { LANG: 'tr_TR.UTF-8', LC_ALL: 'tr_TR.UTF-8' },
      },
    ],
  };
}

function axisLibc(exercised: boolean): Axis {
  return {
    id: 'libc',
    label: 'libc / stack',
    description:
      'musl ships a small default thread stack. Simulated here with ulimit -s without requiring a musl rootfs.',
    fidelity: 'simulated',
    exercised,
    baseline: {
      id: 'glibc-default',
      label: 'default stack',
    },
    variants: [
      {
        id: 'small-stack',
        label: '128 KiB stack',
        ulimit: { stackKb: 128 },
      },
    ],
  };
}

function axisNode(exercised: boolean): Axis {
  return {
    id: 'node',
    label: 'Node major',
    description:
      'Native addon ABI and V8 behaviour shift across majors; a passing CI on one version is not evidence for another.',
    fidelity: 'native',
    exercised,
    baseline: {
      id: 'node-20',
      label: 'Node 20',
      commandPrefix: 'npx -y node@20 --',
    },
    variants: [
      {
        id: 'node-18',
        label: 'Node 18',
        commandPrefix: 'npx -y node@18 --',
      },
      {
        id: 'node-22',
        label: 'Node 22',
        commandPrefix: 'npx -y node@22 --',
      },
    ],
  };
}

const briefLikelyReal: ReproBrief = {
  sourceUrl: 'https://github.com/example/ledger/issues/842',
  fetchedAt: '2026-08-29T18:02:11.000Z',
  observed: 'parseAmount("1.234,56") throws RangeError on every CI runner and every local shell tried.',
  expected: 'German-formatted decimal parses to 1234.56 without throwing.',
  steps: [
    'Clone example/ledger at commit a1b2c3d',
    'npm ci && npm test -- parseAmount',
    'Observe RangeError in parseAmount for "1.234,56"',
  ],
  versionHints: ['node@20.11', 'ledger@3.4.1'],
  envHints: ['LANG=en_US.UTF-8', 'CI=true'],
  extractorVersion: 'scrapers/github.yaml@2.1.0',
  repaired: false,
};

const briefEnvAttributed: ReproBrief = {
  sourceUrl: 'https://github.com/example/sortkit/issues/119',
  fetchedAt: '2026-08-29T17:44:03.000Z',
  observed: 'Integration test fails only on the reporter’s machine: Turkish locale folds i/İ incorrectly.',
  expected: 'casefold("FILE") === casefold("file") for ASCII identifiers.',
  steps: [
    'Export LANG=tr_TR.UTF-8',
    'cargo test casefold_ascii',
    'Assert fails on İ/i mapping',
  ],
  versionHints: ['rustc 1.79', 'sortkit 0.8.2'],
  envHints: ['LANG=tr_TR.UTF-8'],
  extractorVersion: 'scrapers/github.yaml@2.1.0',
  repaired: true,
};

/** Headline inverse case: baseline fails, UTF-8 locale passes. */
const briefLocaleSort: ReproBrief = {
  sourceUrl: 'https://github.com/example/sortkit/issues/204',
  fetchedAt: '2026-08-29T19:12:00.000Z',
  observed: 'sort(["ä", "z", "a"]) under LANG=C orders as a, z, ä — reporter expected dictionary order.',
  expected: 'UTF-8 collation places ä with a; LANG=C byte-sort is the broken configuration.',
  steps: [
    'cd corpus/locale-sort && ./run.sh',
    'Compare order under LANG=C vs LANG=en_US.UTF-8',
  ],
  versionHints: ['glibc 2.39'],
  envHints: ['LANG=C'],
  extractorVersion: 'scrapers/github.yaml@2.1.0',
  repaired: false,
};

const briefNotProven: ReproBrief = {
  sourceUrl: 'https://github.com/example/edgecache/issues/55',
  fetchedAt: '2026-08-29T16:10:44.000Z',
  observed: 'Reporter sees stale CDN responses from a mobile carrier IP in São Paulo.',
  expected: 'Cache keys ignore network path; every geo returns the same object.',
  steps: [
    'Hit https://cdn.example/edgecache/v1/manifest.json',
    'Compare ETag from residential BR vs datacenter US',
  ],
  versionHints: ['edgecache@1.2.0'],
  envHints: ['geo≈BR', 'mobile carrier'],
  extractorVersion: 'scrapers/github.yaml@2.0.4',
  repaired: false,
};

const yamlGithub = `host: github.com
match:
  path: /(?<owner>[^/]+)/(?<repo>[^/]+)/issues/(?<n>\\\\d+)
extract:
  observed: ".js-comment-body p:first-of-type"
  expected: "text:expected"
  steps: ".js-comment-body ol li"
`;

/** Likely real: baseline and every exercised variant fail the same way. */
export const fixtureLikelyReal: FixtureCase = {
  id: 'likely_real',
  sourceUrl: briefLikelyReal.sourceUrl,
  summary: 'parseAmount rejects German decimals on every environment exercised.',
  brief: briefLikelyReal,
  scraperYaml: yamlGithub,
  repairHistory: [],
  axes: [axisLocale(true), axisNode(true), axisLibc(false)],
  results: [
    {
      axisId: 'locale',
      fidelity: 'native',
      variantId: 'C',
      isBaseline: true,
      outcome: 'fail',
      exitCode: 1,
      signature: 'RangeError:parseAmount:invalid_group',
      stdout: '',
      stderr: 'RangeError: invalid group separator\n    at parseAmount (src/money.ts:44:11)\n',
      durationMs: 812,
      startedAt: '2026-08-29T18:03:01.000Z',
    },
    {
      axisId: 'locale',
      fidelity: 'native',
      variantId: 'en_US.UTF-8',
      isBaseline: false,
      outcome: 'fail',
      exitCode: 1,
      signature: 'RangeError:parseAmount:invalid_group',
      stdout: '',
      stderr: 'RangeError: invalid group separator\n    at parseAmount (src/money.ts:44:11)\n',
      durationMs: 790,
      startedAt: '2026-08-29T18:03:02.000Z',
    },
    {
      axisId: 'locale',
      fidelity: 'native',
      variantId: 'tr_TR.UTF-8',
      isBaseline: false,
      outcome: 'fail',
      exitCode: 1,
      signature: 'RangeError:parseAmount:invalid_group',
      stdout: '',
      stderr: 'RangeError: invalid group separator\n    at parseAmount (src/money.ts:44:11)\n',
      durationMs: 804,
      startedAt: '2026-08-29T18:03:03.000Z',
    },
    {
      axisId: 'node',
      fidelity: 'native',
      variantId: 'node-20',
      isBaseline: true,
      outcome: 'fail',
      exitCode: 1,
      signature: 'RangeError:parseAmount:invalid_group',
      stdout: '',
      stderr: 'RangeError: invalid group separator\n    at parseAmount (src/money.ts:44:11)\n',
      durationMs: 1102,
      startedAt: '2026-08-29T18:03:04.000Z',
    },
    {
      axisId: 'node',
      fidelity: 'native',
      variantId: 'node-18',
      isBaseline: false,
      outcome: 'fail',
      exitCode: 1,
      signature: 'RangeError:parseAmount:invalid_group',
      stdout: '',
      stderr: 'RangeError: invalid group separator\n    at parseAmount (src/money.ts:44:11)\n',
      durationMs: 1244,
      startedAt: '2026-08-29T18:03:05.000Z',
    },
    {
      axisId: 'node',
      fidelity: 'native',
      variantId: 'node-22',
      isBaseline: false,
      outcome: 'fail',
      exitCode: 1,
      signature: 'RangeError:parseAmount:invalid_group',
      stdout: '',
      stderr: 'RangeError: invalid group separator\n    at parseAmount (src/money.ts:44:11)\n',
      durationMs: 998,
      startedAt: '2026-08-29T18:03:06.000Z',
    },
  ],
  verdict: {
    kind: 'likely_real',
    attributedAxes: [],
    statement:
      'Likely real: every exercised environment failed with the same signature. The environment does not explain it.',
    untestedAxes: [
      {
        id: 'libc',
        label: 'libc / stack',
        reason: 'Declared in registry but not exercised for this run.',
      },
      untestedTimezone,
      untestedFilesystem,
      untestedProxy,
    ],
    evidence: [],
  },
  postTargetRef: 'https://github.com/example/ledger/issues/842',
};

/** Environment-attributed: baseline passes; Turkish locale fails. */
export const fixtureEnvAttributed: FixtureCase = {
  id: 'env_attributed',
  sourceUrl: briefEnvAttributed.sourceUrl,
  summary: 'casefold fails under tr_TR; baseline C locale passes.',
  brief: briefEnvAttributed,
  scraperYaml: yamlGithub,
  repairHistory: [
    '2026-08-29T17:43:12Z — extractor regenerated (schema_invalid: missing steps list)',
    '2026-08-29T17:44:03Z — re-fetch succeeded with scrapers/github.yaml@2.1.0',
  ],
  axes: [axisLocale(true), axisLibc(true), axisNode(false)],
  results: [
    {
      axisId: 'locale',
      fidelity: 'native',
      variantId: 'C',
      isBaseline: true,
      outcome: 'pass',
      exitCode: 0,
      signature: '',
      stdout: 'test casefold_ascii ... ok\n',
      stderr: '',
      durationMs: 420,
      startedAt: '2026-08-29T17:45:00.000Z',
    },
    {
      axisId: 'locale',
      fidelity: 'native',
      variantId: 'en_US.UTF-8',
      isBaseline: false,
      outcome: 'pass',
      exitCode: 0,
      signature: '',
      stdout: 'test casefold_ascii ... ok\n',
      stderr: '',
      durationMs: 438,
      startedAt: '2026-08-29T17:45:01.000Z',
    },
    {
      axisId: 'locale',
      fidelity: 'native',
      variantId: 'tr_TR.UTF-8',
      isBaseline: false,
      outcome: 'fail',
      exitCode: 101,
      signature: 'assert:casefold:i_dotted',
      stdout: 'test casefold_ascii ... FAILED\n',
      stderr:
        'thread \'casefold_ascii\' panicked at \'assertion failed: casefold(\"FILE\") == casefold(\"file\")\'\n',
      durationMs: 455,
      startedAt: '2026-08-29T17:45:02.000Z',
    },
    {
      axisId: 'libc',
      variantId: 'glibc-default',
      fidelity: 'simulated',
      isBaseline: true,
      outcome: 'pass',
      exitCode: 0,
      signature: '',
      stdout: 'test casefold_ascii ... ok\n',
      stderr: '',
      durationMs: 401,
      startedAt: '2026-08-29T17:45:03.000Z',
    },
    {
      axisId: 'libc',
      variantId: 'small-stack',
      fidelity: 'simulated',
      isBaseline: false,
      outcome: 'pass',
      exitCode: 0,
      signature: '',
      stdout: 'test casefold_ascii ... ok\n',
      stderr: '',
      durationMs: 412,
      startedAt: '2026-08-29T17:45:04.000Z',
    },
  ],
  verdict: {
    kind: 'env_attributed',
    attributedAxes: ['locale'],
    statement:
      'Environment-attributed: fails under locale=tr_TR.UTF-8, passes under locale=C.',
    untestedAxes: [
      {
        id: 'node',
        label: 'Node major',
        reason: 'Declared in registry but not exercised for this run.',
      },
      untestedTimezone,
      untestedProxy,
    ],
    evidence: [],
  },
  postTargetRef: 'https://github.com/example/sortkit/issues/119',
};

/**
 * locale-sort — direction-agnostic inverse: baseline FAILS, variant PASSES.
 * Names the working configuration. Pass rows are not anomalies.
 */
export const fixtureLocaleSort: FixtureCase = {
  id: 'locale-sort',
  sourceUrl: briefLocaleSort.sourceUrl,
  summary: 'Byte-sort under LANG=C; dictionary order under en_US.UTF-8.',
  brief: briefLocaleSort,
  scraperYaml: yamlGithub,
  repairHistory: [],
  axes: [axisLocale(true), axisLibc(true), axisNode(false)],
  results: [
    {
      axisId: 'locale',
      fidelity: 'native',
      variantId: 'C',
      isBaseline: true,
      outcome: 'fail',
      exitCode: 1,
      signature: 'assert:sort:byte_order',
      stdout: 'got: a z ä\nwant: a ä z\n',
      stderr: 'AssertionError: sort order under LANG=C\n',
      durationMs: 310,
      startedAt: '2026-08-29T19:13:00.000Z',
    },
    {
      axisId: 'locale',
      fidelity: 'native',
      variantId: 'en_US.UTF-8',
      isBaseline: false,
      outcome: 'pass',
      exitCode: 0,
      signature: '',
      stdout: 'sort order ok\n',
      stderr: '',
      durationMs: 298,
      startedAt: '2026-08-29T19:13:01.000Z',
    },
    {
      axisId: 'locale',
      fidelity: 'native',
      variantId: 'tr_TR.UTF-8',
      isBaseline: false,
      outcome: 'pass',
      exitCode: 0,
      signature: '',
      stdout: 'sort order ok\n',
      stderr: '',
      durationMs: 305,
      startedAt: '2026-08-29T19:13:02.000Z',
    },
    {
      axisId: 'libc',
      variantId: 'glibc-default',
      fidelity: 'native',
      isBaseline: true,
      outcome: 'pass',
      exitCode: 0,
      signature: '',
      stdout: 'sort order ok\n',
      stderr: '',
      durationMs: 280,
      startedAt: '2026-08-29T19:13:03.000Z',
    },
    {
      axisId: 'libc',
      variantId: 'small-stack',
      fidelity: 'simulated',
      isBaseline: false,
      outcome: 'fail',
      exitCode: 139,
      signature: 'SIGSEGV:stack_overflow:simulated',
      stdout: '',
      stderr: 'Segmentation fault (ulimit -s 128 — simulated musl stack)\n',
      durationMs: 120,
      startedAt: '2026-08-29T19:13:04.000Z',
    },
  ],
  verdict: {
    kind: 'env_attributed',
    attributedAxes: ['locale', 'libc'],
    statement:
      'Environment-attributed: fails under locale=C, passes under locale=en_US.UTF-8. Also fails under simulated libc / stack (128 KiB).',
    untestedAxes: [
      {
        id: 'node',
        label: 'Node major',
        reason: 'Declared in registry but not exercised for this run.',
      },
      untestedTimezone,
      untestedProxy,
    ],
    evidence: [],
  },
  postTargetRef: 'https://github.com/example/sortkit/issues/204',
};

/** Not proven: nothing failed. Blindspot list is the product. */
export const fixtureNotProven: FixtureCase = {
  id: 'not_proven',
  sourceUrl: briefNotProven.sourceUrl,
  summary: 'All exercised runners passed; proxy geography was never tested.',
  brief: briefNotProven,
  scraperYaml: yamlGithub,
  repairHistory: [],
  axes: [axisNode(true), axisLocale(true), axisLibc(false)],
  results: [
    {
      // Legacy: omit RunResult.fidelity — Matrix falls back to Axis.fidelity.
      axisId: 'node',
      variantId: 'node-20',
      isBaseline: true,
      outcome: 'pass',
      exitCode: 0,
      signature: '',
      stdout: 'etag match\n',
      stderr: '',
      durationMs: 620,
      startedAt: '2026-08-29T16:12:00.000Z',
    },
    {
      axisId: 'node',
      variantId: 'node-18',
      isBaseline: false,
      outcome: 'pass',
      exitCode: 0,
      signature: '',
      stdout: 'etag match\n',
      stderr: '',
      durationMs: 710,
      startedAt: '2026-08-29T16:12:01.000Z',
    },
    {
      axisId: 'node',
      variantId: 'node-22',
      isBaseline: false,
      outcome: 'pass',
      exitCode: 0,
      signature: '',
      stdout: 'etag match\n',
      stderr: '',
      durationMs: 590,
      startedAt: '2026-08-29T16:12:02.000Z',
    },
    {
      axisId: 'locale',
      variantId: 'C',
      isBaseline: true,
      outcome: 'pass',
      exitCode: 0,
      signature: '',
      stdout: 'etag match\n',
      stderr: '',
      durationMs: 580,
      startedAt: '2026-08-29T16:12:03.000Z',
    },
    {
      axisId: 'locale',
      variantId: 'en_US.UTF-8',
      isBaseline: false,
      outcome: 'pass',
      exitCode: 0,
      signature: '',
      stdout: 'etag match\n',
      stderr: '',
      durationMs: 575,
      startedAt: '2026-08-29T16:12:04.000Z',
    },
    {
      axisId: 'locale',
      variantId: 'tr_TR.UTF-8',
      isBaseline: false,
      outcome: 'pass',
      exitCode: 0,
      signature: '',
      stdout: 'etag match\n',
      stderr: '',
      durationMs: 588,
      startedAt: '2026-08-29T16:12:05.000Z',
    },
  ],
  verdict: {
    kind: 'not_proven',
    attributedAxes: [],
    statement:
      'Not proven: nothing failed in the environments that were run. Absence of failure is not evidence of absence.',
    untestedAxes: [
      {
        id: 'libc',
        label: 'libc / stack',
        reason: 'Declared in registry but not exercised for this run.',
      },
      untestedTimezone,
      untestedFilesystem,
      untestedProxy,
    ],
    evidence: [],
  },
  postTargetRef: 'https://github.com/example/edgecache/issues/55',
};

const briefUnattributed: ReproBrief = {
  sourceUrl: 'https://github.com/example/flaky/issues/7',
  fetchedAt: '2026-08-29T20:01:00.000Z',
  observed: 'Integration test fails intermittently under LANG=en_US.UTF-8; same shell, same binary.',
  expected: 'Deterministic pass or fail for a fixed locale.',
  steps: [
    'Export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8',
    'cargo test sort_stable -- --test-threads=1',
    'Re-run without changing the environment',
  ],
  versionHints: ['rustc 1.79'],
  envHints: ['LANG=en_US.UTF-8'],
  extractorVersion: 'scrapers/github.yaml@2.1.0',
  repaired: false,
};

/**
 * Failure observed, but the matrix cannot attribute it: same configuration
 * both passed and failed (nondeterministic). Stronger than not_proven,
 * weaker than likely_real.
 */
export const fixtureReproducedUnattributed: FixtureCase = {
  id: 'reproduced_unattributed',
  sourceUrl: briefUnattributed.sourceUrl,
  summary: 'Same locale both passed and failed; cannot attribute to environment.',
  brief: briefUnattributed,
  scraperYaml: yamlGithub,
  repairHistory: [],
  axes: [axisLocale(true), axisLibc(false), axisNode(false)],
  results: [
    {
      axisId: 'locale',
      fidelity: 'native',
      variantId: 'en_US.UTF-8',
      isBaseline: false,
      outcome: 'fail',
      exitCode: 101,
      signature: 'assert:sort_stable:order',
      stdout: 'test sort_stable ... FAILED\n',
      stderr: 'assertion failed: left == right\n',
      durationMs: 440,
      startedAt: '2026-08-29T20:02:00.000Z',
    },
    {
      axisId: 'locale',
      fidelity: 'native',
      variantId: 'en_US.UTF-8',
      isBaseline: false,
      outcome: 'pass',
      exitCode: 0,
      signature: '',
      stdout: 'test sort_stable ... ok\n',
      stderr: '',
      durationMs: 412,
      startedAt: '2026-08-29T20:02:01.000Z',
    },
  ],
  verdict: {
    kind: 'reproduced_unattributed',
    attributedAxes: [],
    statement:
      'Reproduced, unattributed: nondeterministic outcomes for locale=en_US.UTF-8 (same configuration both passed and failed); cannot attribute to an environment (2 completed, 0 harness errors).',
    untestedAxes: [
      {
        id: 'libc',
        label: 'libc / stack',
        reason: 'Declared in registry but not exercised for this run.',
      },
      {
        id: 'node',
        label: 'Node major',
        reason: 'Declared in registry but not exercised for this run.',
      },
      untestedTimezone,
      untestedProxy,
    ],
    evidence: [],
  },
  postTargetRef: 'https://github.com/example/flaky/issues/7',
};

export const fixtures: FixtureCase[] = [
  fixtureLocaleSort,
  fixtureLikelyReal,
  fixtureEnvAttributed,
  fixtureReproducedUnattributed,
  fixtureNotProven,
];

export function findFixtureByUrl(url: string): FixtureCase | undefined {
  const normalized = url.trim().replace(/\/$/, '');
  return fixtures.find(
    (f) =>
      f.id === normalized ||
      f.sourceUrl === normalized ||
      f.sourceUrl.replace(/\/$/, '') === normalized,
  );
}
