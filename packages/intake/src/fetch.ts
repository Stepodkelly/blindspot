/**
 * Fetch a page through Bright Data when credentials exist; otherwise plain undici.
 * Always persists raw HTML under snapshots/ so repair is deterministic.
 *
 * Every network path is bounded by AbortSignal.timeout — a captive-portal hang
 * must fail as a fetch error, never as an empty brief or a repair trigger.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetch as undiciFetch, ProxyAgent } from 'undici';

const HERE = dirname(fileURLToPath(import.meta.url));
export const PACKAGE_ROOT = join(HERE, '..');
export const SNAPSHOTS_DIR = join(PACKAGE_ROOT, 'snapshots');

/**
 * Fail-fast default so a captive-portal accept-and-hang cannot wedge the demo UI.
 * Override via opts.timeoutMs or INTAKE_FETCH_TIMEOUT_MS (8000 is appropriate for
 * Bright Data / slow links).
 */
export const DEFAULT_FETCH_TIMEOUT_MS = 1_000;

export class FetchTimeoutError extends Error {
  readonly timeoutMs: number;
  readonly url: string;
  constructor(url: string, timeoutMs: number) {
    super(`Fetch timed out after ${timeoutMs}ms for ${url}`);
    this.name = 'FetchTimeoutError';
    this.url = url;
    this.timeoutMs = timeoutMs;
  }
}

export interface FetchResult {
  url: string;
  html: string;
  snapshotPath: string;
  fetchedAt: string;
  /** True when Bright Data credentials were missing and plain fetch was used. */
  usedPlainFetch: boolean;
  /** True when HTML came from a local fixture / provided body, not the network. */
  fromFixture: boolean;
  via: 'brightdata_proxy' | 'brightdata_unlocker' | 'plain' | 'fixture';
}

export interface FetchOptions {
  /** Skip network; use this HTML (offline demo / fixtures). */
  html?: string;
  /** Override snapshots directory. */
  snapshotsDir?: string;
  /** Override host used in snapshot filename. */
  hostHint?: string;
  /**
   * Network budget in ms. Defaults to INTAKE_FETCH_TIMEOUT_MS or 8000.
   * On expiry throws FetchTimeoutError — callers must NOT run repair.
   */
  timeoutMs?: number;
}

function resolveTimeoutMs(opts: FetchOptions): number {
  if (opts.timeoutMs != null && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0) {
    return opts.timeoutMs;
  }
  const fromEnv = Number(process.env.INTAKE_FETCH_TIMEOUT_MS);
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
  return DEFAULT_FETCH_TIMEOUT_MS;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return 'unknown';
  }
}

function snapshotName(host: string, at: Date): string {
  const ts = at.toISOString().replace(/[:.]/g, '-');
  return `${host}-${ts}.html`;
}

function writeSnapshot(dir: string, host: string, html: string, at: Date): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, snapshotName(host, at));
  writeFileSync(path, html, 'utf8');
  return path;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: string; cause?: { name?: string } };
  return (
    e.name === 'AbortError'
    || e.name === 'TimeoutError'
    || e.code === 'UND_ERR_ABORTED'
    || e.cause?.name === 'AbortError'
    || e.cause?.name === 'TimeoutError'
  );
}

function signalFor(timeoutMs: number): AbortSignal {
  return AbortSignal.timeout(timeoutMs);
}

async function fetchViaUnlocker(
  url: string,
  apiKey: string,
  zone: string,
  timeoutMs: number,
): Promise<string> {
  const endpoint = process.env.BRIGHTDATA_UNLOCKER_URL
    ?? 'https://api.brightdata.com/request';
  const res = await undiciFetch(endpoint, {
    method: 'POST',
    signal: signalFor(timeoutMs),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      zone,
      url,
      format: 'raw',
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Bright Data Unlocker HTTP ${res.status}: ${body.slice(0, 200)}`);
  }
  return await res.text();
}

async function fetchViaProxy(
  url: string,
  proxyUrl: string,
  timeoutMs: number,
): Promise<string> {
  const agent = new ProxyAgent(proxyUrl);
  const res = await undiciFetch(url, {
    dispatcher: agent,
    signal: signalFor(timeoutMs),
    headers: {
      'User-Agent':
        'Mozilla/5.0 (compatible; BlindspotIntake/0.1; +https://github.com/blindspot)',
      Accept: 'text/html,application/xhtml+xml',
    },
  });
  if (!res.ok) {
    throw new Error(`Proxy fetch HTTP ${res.status} for ${url}`);
  }
  return await res.text();
}

async function fetchPlain(url: string, timeoutMs: number): Promise<string> {
  const res = await undiciFetch(url, {
    signal: signalFor(timeoutMs),
    headers: {
      'User-Agent':
        'Mozilla/5.0 (compatible; BlindspotIntake/0.1; +https://github.com/blindspot)',
      Accept: 'text/html,application/xhtml+xml',
    },
  });
  if (!res.ok) {
    throw new Error(`Plain fetch HTTP ${res.status} for ${url}`);
  }
  return await res.text();
}

/**
 * Fetch URL (or use provided HTML). Never hard-fails solely because Bright Data
 * credentials are absent — falls back to plain undici and sets usedPlainFetch.
 *
 * Network timeouts throw FetchTimeoutError. They are NOT extraction failures and
 * must not enter the repair path.
 */
export async function fetchPage(url: string, opts: FetchOptions = {}): Promise<FetchResult> {
  const fetchedAt = new Date();
  const host = opts.hostHint ?? hostOf(url);
  const snapshotsDir = opts.snapshotsDir ?? SNAPSHOTS_DIR;
  const timeoutMs = resolveTimeoutMs(opts);

  if (opts.html != null) {
    const snapshotPath = writeSnapshot(snapshotsDir, host, opts.html, fetchedAt);
    return {
      url,
      html: opts.html,
      snapshotPath,
      fetchedAt: fetchedAt.toISOString(),
      usedPlainFetch: false,
      fromFixture: true,
      via: 'fixture',
    };
  }

  const apiKey = process.env.BRIGHTDATA_API_KEY;
  const zone = process.env.BRIGHTDATA_ZONE;
  const proxyUrl = process.env.BRIGHTDATA_PROXY_URL;

  let html: string;
  let via: FetchResult['via'];
  let usedPlainFetch = false;

  const run = async (): Promise<void> => {
    if (proxyUrl) {
      html = await fetchViaProxy(url, proxyUrl, timeoutMs);
      via = 'brightdata_proxy';
    } else if (apiKey && zone) {
      html = await fetchViaUnlocker(url, apiKey, zone, timeoutMs);
      via = 'brightdata_unlocker';
    } else {
      html = await fetchPlain(url, timeoutMs);
      via = 'plain';
      usedPlainFetch = true;
    }
  };

  try {
    await run();
  } catch (err) {
    if (isAbortError(err)) {
      throw new FetchTimeoutError(url, timeoutMs);
    }
    // Bright Data soft-failure → one plain attempt. Timeouts do not fall through
    // (already rethrown above); only non-timeout BD errors retry once.
    if (!usedPlainFetch && (proxyUrl || (apiKey && zone))) {
      try {
        html = await fetchPlain(url, timeoutMs);
        via = 'plain';
        usedPlainFetch = true;
      } catch (err2) {
        if (isAbortError(err2)) {
          throw new FetchTimeoutError(url, timeoutMs);
        }
        throw err2;
      }
    } else {
      throw err;
    }
  }

  const snapshotPath = writeSnapshot(snapshotsDir, host, html!, fetchedAt);
  return {
    url,
    html: html!,
    snapshotPath,
    fetchedAt: fetchedAt.toISOString(),
    usedPlainFetch,
    fromFixture: false,
    via: via!,
  };
}
