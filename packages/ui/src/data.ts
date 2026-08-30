/**
 * Data-source seam.
 *
 * Modes:
 *  - `demo` — explicit offline fixtures only (adversary / stage without server)
 *  - `live` — HTTP bridge at packages/server; never falls back to fixtures
 *
 * Default is `demo` so unit/adversary imports work without a server.
 * The App sets `live` unless the user opts into the demo-fixtures toggle.
 *
 * TODO: if the bridge base URL changes, update API_BASE only.
 */
import type {
  GetBlindspotsInput,
  GetBlindspotsResult,
  ListAxesResult,
  PostFindingInput,
  PostFindingResult,
  ReproBrief,
  RunMatrixInput,
  RunMatrixResult,
} from '@blindspot/contract';
import {
  findFixtureByUrl,
  fixtures,
  type FixtureCase,
} from './fixtures';

export type DataSourceMode = 'live' | 'demo';

/** Adversary-safe default. App flips to `live` unless demo fixtures are on. */
let mode: DataSourceMode = 'demo';

export function setDataSourceMode(next: DataSourceMode): void {
  mode = next;
}

export function getDataSourceMode(): DataSourceMode {
  return mode;
}

/** One-line switch for the HTTP bridge origin. */
export const API_BASE =
  (typeof import.meta !== 'undefined' &&
    import.meta.env &&
    (import.meta.env.VITE_API_BASE as string | undefined)) ||
  'http://127.0.0.1:8787';

export interface HealthStatus {
  ok: true;
  service: string;
  brightData: { credentialed: boolean; present: string[] };
  exercisedAxes: Array<{ id: string; label: string; fidelity: string }>;
  unexercisedAxes: Array<{ id: string; label: string }>;
  corpus: { present: boolean; root: string };
  intake: { available: boolean; detail: string };
  posting: { allowLivePost: boolean };
}

export interface CorpusRepro {
  id: string;
  label: string;
  expectedAxis: string | null;
}

export interface ListReprosResult {
  repros: CorpusRepro[];
}

export interface ExtractedSource {
  brief: ReproBrief;
  summary: string;
  scraperYaml: string;
  repairHistory: string[];
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

function noDataError(url: string): Error {
  return new Error(`No data for this source: ${url}`);
}

/** Strict lookup — never invent a neighbour fixture. */
export function resolveFixture(reproId: string): FixtureCase {
  const key = reproId.trim().replace(/\/$/, '');
  const found = fixtures.find(
    (f) =>
      f.id === key ||
      f.sourceUrl === key ||
      f.sourceUrl.replace(/\/$/, '') === key ||
      f.brief.sourceUrl === key ||
      f.brief.sourceUrl.replace(/\/$/, '') === key,
  );
  if (!found) throw noDataError(reproId);
  return found;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Backend unreachable at ${API_BASE}${path}: ${detail}. Demo fixtures are off — enable the toggle only for explicit offline demos.`,
    );
  }

  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      throw new Error(
        `Backend returned non-JSON (${res.status}) from ${path}: ${text.slice(0, 200)}`,
      );
    }
  }

  if (!res.ok) {
    const errBody = body as {
      error?: string;
      detail?: string;
      knownReproIds?: string[];
    } | null;
    if (errBody?.error === 'unknown_repro') {
      const known = errBody.knownReproIds?.length
        ? ` Known: ${errBody.knownReproIds.join(', ')}.`
        : '';
      throw new Error(
        `${errBody.detail ?? 'Unknown corpus repro.'}${known}`,
      );
    }
    throw new Error(
      errBody?.detail ||
        errBody?.error ||
        `Backend error ${res.status} from ${path}`,
    );
  }

  return body as T;
}

function isExtractionFailure(
  value: unknown,
): value is { reason: string; detail: string; snapshotPath: string } {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    (v.reason === 'no_match' ||
      v.reason === 'schema_invalid' ||
      v.reason === 'empty') &&
    typeof v.detail === 'string'
  );
}

function isBrief(value: unknown): value is ReproBrief {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v.sourceUrl === 'string' && typeof v.observed === 'string';
}

// ---------------------------------------------------------------------------
// Demo path — fixtures only, keyed by id/url, no shared cursor
// ---------------------------------------------------------------------------

async function demoExtractBrief(sourceUrl: string): Promise<ExtractedSource> {
  await delay(80);
  const found = findFixtureByUrl(sourceUrl);
  if (!found) throw noDataError(sourceUrl);
  return {
    brief: found.brief,
    summary: found.summary,
    scraperYaml: found.scraperYaml,
    repairHistory: found.repairHistory,
  };
}

async function demoListAxes(reproId?: string): Promise<ListAxesResult> {
  await delay(20);
  if (!reproId) {
    // Full demo registry union is not a live claim — require a source.
    throw new Error('listAxes requires a reproId in demo mode');
  }
  return { axes: resolveFixture(reproId).axes };
}

async function demoRunMatrix(input: RunMatrixInput): Promise<RunMatrixResult> {
  await delay(120);
  const case_ = resolveFixture(input.reproId);
  const axisFilter = input.axisIds;
  const results = axisFilter?.length
    ? case_.results.filter((r) => axisFilter.includes(r.axisId))
    : case_.results;
  return {
    results,
    verdict: {
      ...case_.verdict,
      evidence: results,
    },
  };
}

async function demoGetBlindspots(
  input: GetBlindspotsInput,
  reproId: string,
): Promise<GetBlindspotsResult> {
  await delay(20);
  const case_ = resolveFixture(reproId);
  const varied = new Set(input.variedAxisIds);
  return {
    untested: case_.verdict.untestedAxes.filter((a) => !varied.has(a.id)),
  };
}

async function demoPostFinding(
  input: PostFindingInput,
): Promise<PostFindingResult> {
  await delay(80);
  if (input.target.kind === 'dry_run') {
    return { posted: false, url: null };
  }
  const case_ = resolveFixture(input.brief.sourceUrl);
  return {
    posted: true,
    url: case_.postTargetRef + '#blindspot-finding',
  };
}

// ---------------------------------------------------------------------------
// Live path — HTTP bridge; errors surface, never fall back to fixtures
// ---------------------------------------------------------------------------

async function liveExtractBrief(
  sourceUrl: string,
  opts?: { fixture?: boolean },
): Promise<ExtractedSource> {
  const result = await apiFetch<unknown>('/api/intake', {
    method: 'POST',
    body: JSON.stringify({
      url: sourceUrl,
      ...(opts?.fixture ? { fixture: true } : {}),
    }),
  });

  if (isExtractionFailure(result)) {
    throw new Error(
      `No data for this source: ${result.reason} — ${result.detail}`,
    );
  }
  if (!isBrief(result)) {
    throw new Error('Intake returned an unexpected payload');
  }

  return {
    brief: result,
    summary: result.observed.split('\n')[0] ?? result.observed,
    scraperYaml: '',
    repairHistory: result.repaired
      ? ['Extractor was repaired during this fetch.']
      : [],
  };
}

async function liveListAxes(): Promise<ListAxesResult> {
  return apiFetch<ListAxesResult>('/api/axes');
}

async function liveRunMatrix(input: RunMatrixInput): Promise<RunMatrixResult> {
  return apiFetch<RunMatrixResult>('/api/matrix', {
    method: 'POST',
    body: JSON.stringify({
      reproId: input.reproId,
      ...(input.axisIds ? { axisIds: input.axisIds } : {}),
    }),
  });
}

async function livePostFinding(
  input: PostFindingInput,
): Promise<PostFindingResult> {
  return apiFetch<PostFindingResult>('/api/finding', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function extractBrief(
  sourceUrl: string,
  opts?: { fixture?: boolean },
): Promise<ExtractedSource> {
  if (mode === 'demo') return demoExtractBrief(sourceUrl);
  return liveExtractBrief(sourceUrl, opts);
}

export async function listAxes(reproId?: string): Promise<ListAxesResult> {
  if (mode === 'demo') return demoListAxes(reproId);
  return liveListAxes();
}

export async function runMatrix(input: RunMatrixInput): Promise<RunMatrixResult> {
  if (mode === 'demo') return demoRunMatrix(input);
  return liveRunMatrix(input);
}

export async function getBlindspots(
  input: GetBlindspotsInput,
  reproId?: string,
): Promise<GetBlindspotsResult> {
  if (mode === 'demo') {
    if (!reproId) throw new Error('getBlindspots requires reproId in demo mode');
    return demoGetBlindspots(input, reproId);
  }
  // Live: derive from axes health / last verdict client-side; no dedicated route.
  const health = await fetchHealth();
  const varied = new Set(input.variedAxisIds);
  return {
    untested: health.unexercisedAxes
      .filter((a) => !varied.has(a.id))
      .map((a) => ({
        id: a.id,
        label: a.label,
        reason: 'Declared in registry but not exercised.',
      })),
  };
}

export async function postFinding(
  input: PostFindingInput,
): Promise<PostFindingResult> {
  if (mode === 'demo') return demoPostFinding(input);
  return livePostFinding(input);
}

export async function fetchHealth(): Promise<HealthStatus> {
  return apiFetch<HealthStatus>('/api/health');
}

/** Live corpus catalogue for the matrix repro picker. */
export async function listRepros(): Promise<ListReprosResult> {
  if (mode === 'demo') {
    return {
      repros: fixtures.map((f) => ({
        id: f.id,
        label: f.id,
        expectedAxis: null,
      })),
    };
  }
  return apiFetch<ListReprosResult>('/api/repros');
}

/** Explicit demo catalogue — only shown when the demo-fixtures toggle is on. */
export function listDemoSources(): { url: string; label: string; kind: string }[] {
  return fixtures.map((f) => ({
    url: f.sourceUrl,
    label: f.summary,
    kind: f.verdict.kind,
  }));
}
