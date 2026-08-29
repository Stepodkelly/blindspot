/**
 * Optional bridge to @blindspot/intake.
 *
 * Intake is a parallel workstream. The HTTP server must boot and serve
 * /api/matrix even when that package is missing or unfinished.
 */

import type { ExtractionFailure, ReproBrief } from '@blindspot/contract';

export type IntakeResult = ReproBrief | ExtractionFailure;

export interface IntakeRequest {
  url: string;
  simulateBreak?: boolean;
  /** Optional offline fixture passthrough for intake's fetchAndExtract. */
  fixture?: boolean | string;
}

export interface IntakeCapability {
  available: boolean;
  detail: string;
}

type IntakeFn = (
  url: string,
  opts?: { simulateBreak?: boolean; fixture?: boolean | string },
) => Promise<IntakeResult>;

let cachedSuccess: { fn: IntakeFn; detail: string } | null = null;

function looksLikeBrief(value: unknown): value is ReproBrief {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.sourceUrl === 'string' &&
    typeof v.fetchedAt === 'string' &&
    typeof v.observed === 'string' &&
    typeof v.expected === 'string' &&
    Array.isArray(v.steps) &&
    typeof v.extractorVersion === 'string' &&
    typeof v.repaired === 'boolean'
  );
}

function looksLikeFailure(value: unknown): value is ExtractionFailure {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    (v.reason === 'no_match' ||
      v.reason === 'schema_invalid' ||
      v.reason === 'empty') &&
    typeof v.detail === 'string' &&
    typeof v.snapshotPath === 'string'
  );
}

function unwrapIntakeResult(raw: unknown): IntakeResult {
  if (looksLikeBrief(raw) || looksLikeFailure(raw)) return raw;
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    // Prefer ExtractResult shape: { ok, brief } | { ok, failure }
    if (obj.ok === true && looksLikeBrief(obj.brief)) return obj.brief;
    if (obj.ok === false && looksLikeFailure(obj.failure)) return obj.failure;
    if (looksLikeBrief(obj.brief)) return obj.brief;
    if (looksLikeFailure(obj.failure)) return obj.failure;
    if (looksLikeFailure(obj.error)) return obj.error;
  }
  throw new Error(
    'Intake returned a value that is neither ReproBrief nor ExtractionFailure',
  );
}

function pickIntakeFn(mod: Record<string, unknown>): IntakeFn | null {
  // Prefer high-level URL entry points. Do NOT use bare `extract` — that is
  // (html, config, opts) in the intake package, not a URL intake.
  const preferredNames = [
    'runIntake',
    'intake',
    'extractBrief',
    'fetchAndExtract',
    'default',
  ] as const;

  for (const name of preferredNames) {
    const candidate = mod[name];
    if (typeof candidate !== 'function') continue;
    const fn = candidate as (...args: unknown[]) => unknown;
    return async (url, opts) => {
      const raw = await fn(url, opts ?? {});
      return unwrapIntakeResult(raw);
    };
  }
  return null;
}

export async function resolveIntake(): Promise<{
  fn: IntakeFn | null;
  detail: string;
}> {
  if (cachedSuccess) return cachedSuccess;
  try {
    // Dynamic specifier so tsc succeeds when @blindspot/intake is not on disk yet.
    const specifier: string = '@blindspot/intake';
    const mod = (await import(specifier)) as Record<string, unknown>;
    const fn = pickIntakeFn(mod);
    if (fn) {
      cachedSuccess = { fn, detail: 'live' };
      return cachedSuccess;
    }
    return {
      fn: null,
      detail:
        '@blindspot/intake loaded but exported no runIntake/intake/extractBrief entry point',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      fn: null,
      detail: `intake unavailable: ${msg}`,
    };
  }
}

export async function intakeCapability(): Promise<IntakeCapability> {
  const resolved = await resolveIntake();
  return {
    available: resolved.fn !== null,
    detail: resolved.detail,
  };
}

export async function runIntake(req: IntakeRequest): Promise<IntakeResult> {
  const resolved = await resolveIntake();
  if (!resolved.fn) {
    const err = new Error(resolved.detail);
    (err as Error & { code: string }).code = 'intake_unavailable';
    throw err;
  }
  return resolved.fn(req.url, {
    simulateBreak: req.simulateBreak === true,
    ...(req.fixture !== undefined ? { fixture: req.fixture } : {}),
  });
}
