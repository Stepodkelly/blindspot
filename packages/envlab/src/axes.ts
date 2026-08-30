/**
 * Axis registry for Blindspot envlab.
 *
 * INVARIANT: every Variant differs from its axis baseline along exactly one
 * variable (env.KEY | ulimit.field | proxy | commandPrefix | container.field).
 * Enforced at load. ContainerSpecs are compared field-by-field — never as one
 * opaque blob — so image + cpu + memory cannot hide behind a single "container" diff.
 */

import type {
  Axis,
  ContainerSpec,
  MatrixSkipContext,
  ProxySpec,
  UntestedAxis,
  Ulimits,
  Variant,
} from '@blindspot/contract';
import { daytonaConfigured } from './daytona.js';

function proxyEqual(a?: ProxySpec, b?: ProxySpec): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.provider === b.provider && a.type === b.type && a.geo === b.geo;
}

/** Dimensions / variables a Variant may override — exactly one total. */
type UlimitField = 'stackKb' | 'memKb' | 'nofile';

function envKeyDiffs(
  baseline?: Record<string, string>,
  variant?: Record<string, string>,
): string[] {
  const a = baseline ?? {};
  const b = variant ?? {};
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const changed: string[] = [];
  for (const k of keys) {
    if ((a[k] ?? undefined) !== (b[k] ?? undefined)) changed.push(`env.${k}`);
  }
  return changed;
}

function ulimitFieldDiffs(baseline?: Ulimits, variant?: Ulimits): string[] {
  const fields: UlimitField[] = ['stackKb', 'memKb', 'nofile'];
  const changed: string[] = [];
  for (const f of fields) {
    if ((baseline?.[f] ?? undefined) !== (variant?.[f] ?? undefined)) {
      changed.push(`ulimit.${f}`);
    }
  }
  return changed;
}

/**
 * Field-level container diffs. Absent ContainerSpec ≡ every field undefined.
 * Presence/absence of the object itself is never a single opaque `container`
 * token — flipping image+cpu+memory always yields three named diffs.
 */
export function containerFieldDiffs(
  baseline?: ContainerSpec,
  variant?: ContainerSpec,
): string[] {
  const changed: string[] = [];
  if ((baseline?.image ?? undefined) !== (variant?.image ?? undefined)) {
    changed.push('container.image');
  }
  if (
    (baseline?.resources?.cpu ?? undefined) !==
    (variant?.resources?.cpu ?? undefined)
  ) {
    changed.push('container.resources.cpu');
  }
  if (
    (baseline?.resources?.memory ?? undefined) !==
    (variant?.resources?.memory ?? undefined)
  ) {
    changed.push('container.resources.memory');
  }
  return changed;
}

/**
 * Count every changed variable (per env key, per ulimit field, per container
 * field, proxy, commandPrefix). Exactly one may differ.
 */
export function differingVariables(baseline: Variant, variant: Variant): string[] {
  const diffs: string[] = [
    ...envKeyDiffs(baseline.env, variant.env),
    ...ulimitFieldDiffs(baseline.ulimit, variant.ulimit),
    ...containerFieldDiffs(baseline.container, variant.container),
  ];
  if (!proxyEqual(baseline.proxy, variant.proxy)) diffs.push('proxy');
  if ((baseline.commandPrefix ?? '') !== (variant.commandPrefix ?? '')) {
    diffs.push('commandPrefix');
  }
  return diffs;
}

/**
 * Reject any Variant that differs from its axis baseline along more than one
 * variable. Also reject no-ops, empty variant lists on exercised axes,
 * duplicate axis ids, and variant ids that collide with the baseline.
 */
export function validateRegistry(axes: Axis[]): void {
  const seenIds = new Set<string>();
  for (const axis of axes) {
    if (seenIds.has(axis.id)) {
      throw new Error(
        `Duplicate axis id "${axis.id}": every registry.find() returns the first match, ` +
          `so later fidelity/exercised flags are unreachable.`,
      );
    }
    seenIds.add(axis.id);

    if (axis.exercised && axis.variants.length === 0) {
      throw new Error(
        `Axis "${axis.id}" is marked exercised but declares no variants; ` +
          `it can never localize a failure.`,
      );
    }

    const baselineIds = new Set([axis.baseline.id]);
    for (const variant of axis.variants) {
      if (baselineIds.has(variant.id)) {
        throw new Error(
          `Axis "${axis.id}" variant id "${variant.id}" collides with the baseline id; ` +
            `attribution sentences become self-contradictory.`,
        );
      }
      const diffs = differingVariables(axis.baseline, variant);
      if (diffs.length !== 1) {
        throw new Error(
          `Axis "${axis.id}" variant "${variant.id}" violates single-dimension / single-variable invariant: ` +
            `differs from baseline on [${diffs.join(', ') || 'nothing'}] ` +
            `(expected exactly one of: env.<key>, ulimit.<field>, proxy, commandPrefix, ` +
            `container.image, container.resources.cpu, container.resources.memory). ` +
            `Two-variable variants make attribution dishonest.`,
        );
      }
    }
  }
}

/** Reasons for UntestedAxis — kept beside the registry, never hardcoded in verdict. */
const AXIS_REASONS: Record<string, string> = {
  locale: 'Locale / collation not varied in this matrix.',
  timezone: 'Timezone / DST boundary not varied in this matrix.',
  stack: 'Thread stack size not varied in this matrix.',
  runtime:
    'DAYTONA_API_KEY unset; runtime axis needs container images with different Python minors.',
  network:
    'BRIGHTDATA_PROXY_URL unset; residential geo proxy axis declared but not exercised.',
  libc: 'DAYTONA_API_KEY unset; libc axis needs Alpine (musl) vs Debian (glibc) containers.',
  arch: 'CPU architecture (x86_64 vs aarch64) requires a different machine or emulator.',
  page_size: 'OS page size is fixed for the running kernel and not controllable per process.',
  filesystem_case:
    'Case-sensitive vs case-insensitive filesystem requires a different volume or OS.',
  memory:
    'DAYTONA_API_KEY unset; memory axis needs Daytona sandbox resource limits.',
  cpu_count:
    'DAYTONA_API_KEY unset; cpu_count axis needs Daytona sandbox CPU allocation.',
};

export function reasonForAxis(axis: Axis): string {
  return AXIS_REASONS[axis.id] ?? `Axis "${axis.id}" was not exercised.`;
}

export function toUntestedAxes(axes: Axis[]): UntestedAxis[] {
  return axes
    .filter((a) => !a.exercised)
    .map((a) => ({
      id: a.id,
      label: a.label,
      reason: reasonForAxis(a),
    }));
}

/** Blindspots = registry axes whose ids are not in the varied set. */
export function blindspotsFromVaried(
  registry: Axis[],
  variedAxisIds: string[],
): UntestedAxis[] {
  const varied = new Set(variedAxisIds);
  return registry
    .filter((a) => !varied.has(a.id))
    .map((a) => ({
      id: a.id,
      label: a.label,
      reason: reasonForAxis(a),
    }));
}

function buildRuntimeAxis(): Axis {
  // Daytona-only: different Python images. Never fall back to a local python3
  // swap and call it the same native observation.
  const available = daytonaConfigured();
  return {
    id: 'runtime',
    label: 'Runtime',
    description:
      'Python minor-version differences change stdlib behavior, hash randomization defaults, and C-extension ABI. Exercised via Daytona images (python:3.12-slim vs python:3.11-slim).',
    fidelity: 'native',
    backend: 'daytona',
    baseline: {
      id: 'python-3.12',
      label: 'python 3.12',
      container: { image: 'python:3.12-slim' },
    },
    variants: [
      {
        id: 'python-3.11',
        label: 'python 3.11',
        container: { image: 'python:3.11-slim' },
      },
    ],
    exercised: available,
  };
}

function buildNetworkAxis(): Axis {
  const proxyUrl = process.env.BRIGHTDATA_PROXY_URL;
  const baseline: Variant = {
    id: 'direct',
    label: 'direct egress',
  };

  const geos = [
    { geo: 'us', id: 'proxy-us', label: 'Bright Data US' },
    { geo: 'de', id: 'proxy-de', label: 'Bright Data DE' },
  ] as const;

  const variants: Variant[] = geos.map((g) => ({
    id: g.id,
    label: g.label,
    proxy: {
      provider: 'brightdata',
      type: 'residential',
      geo: g.geo,
    },
  }));

  return {
    id: 'network',
    label: 'Network',
    description:
      'Residential egress geo changes CDN routing, bot scoring, and geo-gated responses. Requires BRIGHTDATA_PROXY_URL.',
    fidelity: 'native',
    backend: 'local',
    baseline,
    variants,
    exercised: Boolean(proxyUrl && proxyUrl.length > 0),
  };
}

function buildRegistry(): Axis[] {
  const locale: Axis = {
    id: 'locale',
    label: 'Locale',
    description:
      'Locale controls collation, number/date formatting, and character classification. Sort order and regex character classes diverge under non-C locales.',
    fidelity: 'native',
    backend: 'local',
    baseline: {
      id: 'C',
      label: 'LC_ALL=C',
      env: { LC_ALL: 'C' },
    },
    variants: [
      {
        id: 'en_US.UTF-8',
        label: 'LC_ALL=en_US.UTF-8',
        env: { LC_ALL: 'en_US.UTF-8' },
      },
    ],
    exercised: true,
  };

  const timezone: Axis = {
    id: 'timezone',
    label: 'Timezone',
    description:
      'Timezone and DST rules change local wall-clock interpretation. Pacific/Auckland is across the dateline with DST, a common source of off-by-a-day bugs.',
    fidelity: 'native',
    backend: 'local',
    baseline: {
      id: 'UTC',
      label: 'TZ=UTC',
      env: { TZ: 'UTC' },
    },
    variants: [
      {
        id: 'Pacific/Auckland',
        label: 'TZ=Pacific/Auckland',
        env: { TZ: 'Pacific/Auckland' },
      },
    ],
    exercised: true,
  };

  const stack: Axis = {
    id: 'stack',
    label: 'Stack',
    description:
      'SIMULATED (local): ulimit -s 128 mimics musl\'s small default thread stack without being musl. ' +
      'A native musl observation requires the libc axis under Daytona (Alpine vs Debian). Kept local so the demo stays immediate.',
    fidelity: 'simulated',
    backend: 'local',
    baseline: {
      id: 'stack-8192',
      label: 'ulimit -s 8192',
      ulimit: { stackKb: 8192 },
    },
    variants: [
      {
        id: 'stack-128',
        label: 'ulimit -s 128',
        ulimit: { stackKb: 128 },
      },
    ],
    exercised: true,
  };

  const daytonaOn = daytonaConfigured();

  const libc: Axis = {
    id: 'libc',
    label: 'libc',
    description:
      'glibc vs musl differ in locale, DNS, threading, and symbol versioning — including default thread stack size (~8MB vs ~128KB). Native observation via Daytona: Debian vs Alpine.',
    fidelity: 'native',
    backend: 'daytona',
    baseline: {
      id: 'glibc',
      label: 'debian (glibc)',
      container: { image: 'debian:bookworm-slim' },
    },
    variants: [
      {
        id: 'musl',
        label: 'alpine (musl)',
        container: { image: 'alpine:3.20' },
      },
    ],
    exercised: daytonaOn,
  };

  const arch: Axis = {
    id: 'arch',
    label: 'Architecture',
    description:
      'x86_64 vs aarch64 changes pointer width assumptions, atomics, and prebuilt binary availability.',
    fidelity: 'native',
    backend: 'local',
    baseline: { id: 'host-arch', label: 'host arch' },
    variants: [{ id: 'other-arch', label: 'other arch', env: { BLINDSPOT_ARCH: 'other' } }],
    exercised: false,
  };

  const pageSize: Axis = {
    id: 'page_size',
    label: 'Page size',
    description:
      '4KiB vs 16KiB/64KiB pages affect mmap alignment, JIT assumptions, and some buffer-size heuristics.',
    fidelity: 'native',
    backend: 'local',
    baseline: { id: 'host-page', label: 'host page size' },
    variants: [{ id: 'other-page', label: 'other page size', env: { BLINDSPOT_PAGE_SIZE: 'other' } }],
    exercised: false,
  };

  const filesystemCase: Axis = {
    id: 'filesystem_case',
    label: 'Filesystem case',
    description:
      'Case-insensitive volumes (macOS default APFS) hide collisions that fail on Linux ext4.',
    fidelity: 'native',
    backend: 'local',
    baseline: { id: 'host-fs', label: 'host filesystem' },
    variants: [
      {
        id: 'other-fs-case',
        label: 'other case semantics',
        env: { BLINDSPOT_FS_CASE: 'other' },
      },
    ],
    exercised: false,
  };

  const memory: Axis = {
    id: 'memory',
    label: 'Memory',
    description:
      'Sandbox memory ceilings change GC behavior, OOM kills, and whether large allocations succeed. Exercised via Daytona resources.memory (GiB).',
    fidelity: 'native',
    backend: 'daytona',
    baseline: {
      id: 'mem-2g',
      label: '2 GiB',
      container: { image: 'debian:bookworm-slim', resources: { memory: 2 } },
    },
    variants: [
      {
        id: 'mem-1g',
        label: '1 GiB',
        container: { image: 'debian:bookworm-slim', resources: { memory: 1 } },
      },
    ],
    exercised: daytonaOn,
  };

  const cpuCount: Axis = {
    id: 'cpu_count',
    label: 'CPU count',
    description:
      'Available CPU count changes thread-pool sizing, race windows, and timing-sensitive tests. Exercised via Daytona resources.cpu.',
    fidelity: 'native',
    backend: 'daytona',
    baseline: {
      id: 'cpu-2',
      label: '2 vCPU',
      container: { image: 'debian:bookworm-slim', resources: { cpu: 2 } },
    },
    variants: [
      {
        id: 'cpu-1',
        label: '1 vCPU',
        container: { image: 'debian:bookworm-slim', resources: { cpu: 1 } },
      },
    ],
    exercised: daytonaOn,
  };

  const axes: Axis[] = [
    locale,
    timezone,
    stack,
    buildRuntimeAxis(),
    buildNetworkAxis(),
    libc,
    arch,
    pageSize,
    filesystemCase,
    memory,
    cpuCount,
  ];

  validateRegistry(axes);
  return axes;
}

/** Validated axis registry. Built once at module load. */
export const registry: Axis[] = buildRegistry();

/**
 * Axes to run for a matrix. If the repro declares an expectedAxis that is not
 * exercised, return [] — do not invent evidence by running unrelated axes.
 */
export function axesForRepro(
  repro: { expectedAxis: string | null },
  axisIds?: string[],
): Axis[] {
  if (repro.expectedAxis) {
    const expected = registry.find((a) => a.id === repro.expectedAxis);
    if (expected && !expected.exercised) {
      return [];
    }
  }
  return getExercisedAxes(axisIds);
}

/**
 * Build skip context when axesForRepro returned [] because the repro's
 * expected axis is declared but not exercised. Callers pass this as the
 * optional third argument to computeVerdict.
 */
export function matrixSkipContext(
  repro: { expectedAxis: string | null },
  selectedAxes: Axis[],
): MatrixSkipContext | undefined {
  if (selectedAxes.length > 0) return undefined;
  if (!repro.expectedAxis) return undefined;
  const expected = registry.find((a) => a.id === repro.expectedAxis);
  if (!expected || expected.exercised) return undefined;
  return {
    expectedAxis: expected.id,
    reason: reasonForAxis(expected),
  };
}

export function getExercisedAxes(axisIds?: string[]): Axis[] {
  const exercised = registry.filter((a) => a.exercised);
  if (!axisIds || axisIds.length === 0) return exercised;
  const want = new Set(axisIds);
  const selected = exercised.filter((a) => want.has(a.id));
  const missing = axisIds.filter((id) => !exercised.some((a) => a.id === id));
  if (missing.length > 0) {
    throw new Error(
      `Requested axis ids are not exercised (or unknown): ${missing.join(', ')}`,
    );
  }
  return selected;
}
