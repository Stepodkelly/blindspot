/**
 * Thin HTTP bridge: browser UI → envlab (+ optional intake).
 *
 * Honesty:
 *  - Never invent a verdict; pass through computeVerdict unchanged.
 *  - Never return 200 with a fabricated success shape.
 *  - Live posting requires BLINDSPOT_ALLOW_POST=1; default is dry_run.
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type {
  ListAxesResult,
  PostFindingInput,
  PostFindingResult,
  ReproBrief,
  RunMatrixResult,
  Verdict,
} from '@blindspot/contract';
import {
  axesForRepro,
  computeVerdict,
  matrixSkipContext,
  postFinding,
  registry,
  runMatrix,
} from '@blindspot/envlab';
import {
  listCorpusRepros,
  listKnownReproIds,
  resolveCorpusRepro,
} from './corpus.js';
import { buildHealth } from './health.js';
import { runIntake } from './intake.js';

const VITE_ORIGIN = process.env.BLINDSPOT_UI_ORIGIN ?? 'http://localhost:5173';
const VITE_ORIGIN_RE = /^http:\/\/localhost:51(?:7[3-9]|8\d)$/;

export interface ApiErrorBody {
  error: string;
  detail: string;
  knownReproIds?: string[];
}

const corsOriginSlot = new WeakMap<ServerResponse, string>();

function corsOrigin(req: IncomingMessage): string {
  const requested = req.headers.origin;
  if (typeof requested === 'string' && VITE_ORIGIN_RE.test(requested)) {
    return requested;
  }
  return VITE_ORIGIN;
}

function setCors(res: ServerResponse, req?: IncomingMessage): void {
  const origin = req ? corsOrigin(req) : (corsOriginSlot.get(res) ?? VITE_ORIGIN);
  corsOriginSlot.set(res, origin);
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  setCors(res);
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function sendError(
  res: ServerResponse,
  status: number,
  error: string,
  detail: string,
  extra?: Omit<ApiErrorBody, 'error' | 'detail'>,
): void {
  sendJson(res, status, { error, detail, ...extra } satisfies ApiErrorBody);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    const err = new Error('Request body is not valid JSON');
    (err as Error & { code: string }).code = 'invalid_json';
    throw err;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function looksLikeBrief(value: unknown): value is ReproBrief {
  if (!isRecord(value)) return false;
  return (
    typeof value.sourceUrl === 'string' &&
    typeof value.fetchedAt === 'string' &&
    typeof value.observed === 'string' &&
    typeof value.expected === 'string' &&
    Array.isArray(value.steps) &&
    Array.isArray(value.versionHints) &&
    Array.isArray(value.envHints) &&
    typeof value.extractorVersion === 'string' &&
    typeof value.repaired === 'boolean'
  );
}

function looksLikeVerdict(value: unknown): value is Verdict {
  if (!isRecord(value)) return false;
  return (
    (value.kind === 'likely_real' ||
      value.kind === 'reproduced_unattributed' ||
      value.kind === 'env_attributed' ||
      value.kind === 'not_proven') &&
    Array.isArray(value.attributedAxes) &&
    typeof value.statement === 'string' &&
    Array.isArray(value.untestedAxes) &&
    Array.isArray(value.evidence)
  );
}

async function handleAxes(res: ServerResponse): Promise<void> {
  const result: ListAxesResult = { axes: registry };
  sendJson(res, 200, result);
}

async function handleIntake(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJson(req);
  if (!isRecord(body) || typeof body.url !== 'string' || !body.url.trim()) {
    sendError(res, 400, 'invalid_request', 'Body must include a non-empty string url');
    return;
  }
  const url = body.url.trim();
  // Reject non-URLs before calling intake — a typo'd path must not look like
  // a successful ExtractionFailure / brief.
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      sendError(
        res,
        400,
        'invalid_url',
        `url must be http(s); got protocol "${parsed.protocol}"`,
      );
      return;
    }
  } catch {
    sendError(res, 400, 'invalid_url', `url is not a valid absolute URL: ${url}`);
    return;
  }

  const simulateBreak =
    body.simulateBreak === true || body.simulateBreak === 'true';
  let fixture: boolean | string | undefined;
  if (body.fixture === true || body.fixture === 'true') fixture = true;
  else if (typeof body.fixture === 'string' && body.fixture.length > 0) {
    fixture = body.fixture;
  }

  try {
    const result = await runIntake({
      url,
      simulateBreak,
      ...(fixture !== undefined ? { fixture } : {}),
    });
    // Domain failure (ExtractionFailure) is a real result, not an HTTP error.
    // Unknown hosts are intentional intake territory: stub + repair, not 404.
    sendJson(res, 200, result);
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code: unknown }).code)
        : 'intake_error';
    const detail = err instanceof Error ? err.message : String(err);
    if (code === 'intake_unavailable') {
      sendError(res, 503, 'intake_unavailable', detail);
      return;
    }
    sendError(res, 500, 'intake_error', detail);
  }
}

async function handleRepros(res: ServerResponse): Promise<void> {
  const repros = listCorpusRepros().map((r) => ({
    id: r.id,
    label: r.label,
    expectedAxis: r.expectedAxis,
  }));
  sendJson(res, 200, { repros });
}

async function handleMatrix(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJson(req);
  if (!isRecord(body) || typeof body.reproId !== 'string' || !body.reproId.trim()) {
    sendError(
      res,
      400,
      'invalid_request',
      'Body must include a non-empty string reproId (corpus id, e.g. locale-sort)',
      { knownReproIds: listKnownReproIds() },
    );
    return;
  }

  const reproId = body.reproId.trim();
  const repro = resolveCorpusRepro(reproId);
  if (!repro) {
    sendError(
      res,
      404,
      'unknown_repro',
      `No corpus repro "${reproId}". Pass a corpus id from knownReproIds, not a bug-report URL.`,
      { knownReproIds: listKnownReproIds() },
    );
    return;
  }

  let axisIds: string[] | undefined;
  if (body.axisIds !== undefined) {
    if (
      !Array.isArray(body.axisIds) ||
      !body.axisIds.every((id) => typeof id === 'string')
    ) {
      sendError(res, 400, 'invalid_request', 'axisIds must be an array of strings');
      return;
    }
    axisIds = body.axisIds as string[];
  }

  try {
    const axes = axesForRepro(repro, axisIds);
    const results = await runMatrix(repro, axes);
    // Pass engine verdict through unchanged — never invent or default one.
    const verdict = computeVerdict(
      results,
      registry,
      matrixSkipContext(repro, axes),
    );
    const result: RunMatrixResult = { results, verdict };
    sendJson(res, 200, result);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    // Unknown / unexercised axis selection is a client error.
    if (/not exercised|unknown/i.test(detail)) {
      sendError(res, 400, 'invalid_axes', detail);
      return;
    }
    sendError(res, 500, 'matrix_error', detail);
  }
}

async function handleFinding(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const body = await readJson(req);
  if (!isRecord(body)) {
    sendError(res, 400, 'invalid_request', 'Body must be a JSON object');
    return;
  }

  if (!looksLikeBrief(body.brief)) {
    sendError(res, 400, 'invalid_request', 'Body.brief must be a ReproBrief');
    return;
  }
  if (!looksLikeVerdict(body.verdict)) {
    sendError(res, 400, 'invalid_request', 'Body.verdict must be a Verdict');
    return;
  }

  // Default to dry_run — the only irreversible action requires explicit target
  // and BLINDSPOT_ALLOW_POST=1 for a live post.
  let target: PostFindingInput['target'] = {
    kind: 'dry_run',
    ref: 'local',
  };
  if (body.target !== undefined) {
    if (
      !isRecord(body.target) ||
      (body.target.kind !== 'dry_run' &&
        body.target.kind !== 'github_issue_comment') ||
      typeof body.target.ref !== 'string'
    ) {
      sendError(
        res,
        400,
        'invalid_request',
        'Body.target must be { kind: "dry_run" | "github_issue_comment", ref: string }',
      );
      return;
    }
    target = {
      kind: body.target.kind,
      ref: body.target.ref,
    };
  }

  if (target.kind === 'github_issue_comment') {
    if (process.env.BLINDSPOT_ALLOW_POST !== '1') {
      sendError(
        res,
        403,
        'post_not_allowed',
        'Live posts require BLINDSPOT_ALLOW_POST=1. Use target.kind \"dry_run\" or set the flag.',
      );
      return;
    }
  }

  try {
    const result: PostFindingResult = await postFinding(
      body.brief,
      body.verdict,
      target,
    );
    sendJson(res, 200, result);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    sendError(res, 500, 'finding_error', detail);
  }
}

async function handleHealth(res: ServerResponse): Promise<void> {
  const health = await buildHealth();
  sendJson(res, 200, health);
}

async function dispatch(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const method = req.method ?? 'GET';
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const path = url.pathname.replace(/\/+$/, '') || '/';

  setCors(res, req);

  if (method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (method === 'GET' && path === '/api/health') {
    await handleHealth(res);
    return;
  }
  if (method === 'GET' && path === '/api/axes') {
    await handleAxes(res);
    return;
  }
  if (method === 'GET' && path === '/api/repros') {
    await handleRepros(res);
    return;
  }
  if (method === 'POST' && path === '/api/intake') {
    await handleIntake(req, res);
    return;
  }
  if (method === 'POST' && path === '/api/matrix') {
    await handleMatrix(req, res);
    return;
  }
  if (method === 'POST' && path === '/api/finding') {
    await handleFinding(req, res);
    return;
  }

  sendError(res, 404, 'not_found', `No route for ${method} ${path}`);
}

export function createHttpServer() {
  return createServer((req, res) => {
    void dispatch(req, res).catch((err) => {
      const detail = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        if (
          err &&
          typeof err === 'object' &&
          'code' in err &&
          (err as { code: unknown }).code === 'invalid_json'
        ) {
          sendError(res, 400, 'invalid_json', detail);
          return;
        }
        sendError(res, 500, 'internal_error', detail);
      } else {
        res.end();
      }
    });
  });
}
