/**
 * Programmatic API for @blindspot/intake.
 * Used by the HTTP server workstream and the CLI.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ExtractionFailure, ReproBrief } from '@blindspot/contract';
import { extract, loadExtractorConfig, type ExtractorConfig } from './extract.js';
import { fetchPage, PACKAGE_ROOT, type FetchResult } from './fetch.js';
import {
  mangledSelectors,
  readExtractorYaml,
  repairExtractor,
  SCRAPERS_DIR,
  writeExtractorYaml,
  type RepairResult,
} from './repair.js';

/** Demo default: HashiCorp Status incident (no clean public bug API; HTML-only). */
export const DEMO_URL =
  'https://status.hashicorp.com/incidents/api-latency-elevated-us-east-1';

export const DEMO_HOST = 'status.hashicorp.com';

export const DEMO_FIXTURE = join(
  PACKAGE_ROOT,
  'fixtures',
  'status-hashicorp-incident.html',
);

export interface FetchAndExtractOptions {
  /** Use local fixture HTML (offline / venue Wi-Fi safe). */
  fixture?: boolean | string;
  /** Mangle YAML selectors first to demo break-and-recover. */
  simulateBreak?: boolean;
  /** Skip repair on failure. */
  skipRepair?: boolean;
  /** Override scrapers dir. */
  scrapersDir?: string;
  /**
   * Network budget forwarded to fetchPage. On timeout, fetchPage throws
   * FetchTimeoutError and this function does NOT run repair — a network
   * failure is not evidence that selectors are stale.
   */
  timeoutMs?: number;
}

export interface FetchAndExtractSuccess {
  ok: true;
  brief: ReproBrief;
  fetch: FetchResult;
  repair: RepairResult | null;
  extractorPath: string;
}

export interface FetchAndExtractFailure {
  ok: false;
  failure: ExtractionFailure;
  fetch: FetchResult;
  repair: RepairResult | null;
  extractorPath: string;
}

export type FetchAndExtractResult = FetchAndExtractSuccess | FetchAndExtractFailure;

function hostFromUrl(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return DEMO_HOST;
  }
}

function scraperPathFor(host: string, scrapersDir: string): string {
  return join(scrapersDir, `${host}.yaml`);
}

/**
 * Full intake pipeline: fetch → extract → repair-on-failure → ReproBrief.
 */
export async function fetchAndExtract(
  url: string = DEMO_URL,
  opts: FetchAndExtractOptions = {},
): Promise<FetchAndExtractResult> {
  const scrapersDir = opts.scrapersDir ?? SCRAPERS_DIR;
  const host = hostFromUrl(url);
  const extractorPath = scraperPathFor(host, scrapersDir);

  let htmlOverride: string | undefined;
  if (opts.fixture) {
    const fixturePath = typeof opts.fixture === 'string' ? opts.fixture : DEMO_FIXTURE;
    htmlOverride = readFileSync(fixturePath, 'utf8');
  }

  // fetchPage throws FetchTimeoutError / network errors — do not catch and
  // repair; a hung peer is not a stale-selector signal.
  const fetched = await fetchPage(url, {
    html: htmlOverride,
    hostHint: host,
    timeoutMs: opts.timeoutMs,
  });

  let config: ExtractorConfig;
  try {
    config = loadExtractorConfig(extractorPath);
  } catch {
    // No scraper yet — synthesize a stub so repair can populate it.
    config = {
      version: '0.0.0',
      host,
      sourceUrlDefault: url,
      fields: {
        observed: { selector: '.missing-observed' },
        expected: { selector: '.missing-expected' },
        steps: { selector: '.missing-steps li', multi: true },
        versionHints: { selector: '.missing-version' },
        envHints: { selector: '.missing-env' },
      },
    };
    writeExtractorYaml(extractorPath, config);
  }

  let working = config;
  if (opts.simulateBreak) {
    working = mangledSelectors(config);
    writeExtractorYaml(extractorPath, working);
  }

  let result = extract(fetched.html, working, {
    sourceUrl: url,
    fetchedAt: fetched.fetchedAt,
    snapshotPath: fetched.snapshotPath,
    repaired: false,
  });

  let repair: RepairResult | null = null;

  if (!result.ok && !opts.skipRepair) {
    repair = await repairExtractor({
      host,
      html: fetched.html,
      snapshotPath: fetched.snapshotPath,
      previous: working,
      failure: result.failure,
      yamlPath: extractorPath,
      sourceUrl: url,
    });

    if (repair.repaired) {
      result = extract(fetched.html, repair.config, {
        sourceUrl: url,
        fetchedAt: fetched.fetchedAt,
        snapshotPath: fetched.snapshotPath,
        repaired: true,
      });
    }
  } else if (opts.simulateBreak && result.ok) {
    // Break didn't take — restore is still the working config
  }

  // Restore canonical YAML if simulate-break left a mangled file but repair fixed it;
  // if extract succeeded without repair after mangling (shouldn't), rewrite original.
  if (opts.simulateBreak && result.ok && repair?.repaired) {
    // already written by repairExtractor
  } else if (opts.simulateBreak && result.ok && !repair?.repaired) {
    writeExtractorYaml(extractorPath, { ...config, version: config.version });
  }

  if (result.ok) {
    return {
      ok: true,
      brief: result.brief,
      fetch: fetched,
      repair,
      extractorPath,
    };
  }

  return {
    ok: false,
    failure: result.failure,
    fetch: fetched,
    repair,
    extractorPath,
  };
}

export { extract, loadExtractorConfig } from './extract.js';
export {
  fetchPage,
  PACKAGE_ROOT,
  SNAPSHOTS_DIR,
  DEFAULT_FETCH_TIMEOUT_MS,
  FetchTimeoutError,
} from './fetch.js';
export type { FetchResult, FetchOptions } from './fetch.js';
export {
  repairExtractor,
  heuristicRepair,
  mangledSelectors,
  SCRAPERS_DIR,
  REPAIRS_DIR,
} from './repair.js';
export type { ExtractorConfig, ExtractResult } from './extract.js';
export type { RepairResult } from './repair.js';
export type { ReproBrief, ExtractionFailure } from '@blindspot/contract';

/** Restore the known-good demo scraper (idempotent). */
export function restoreDemoScraper(scrapersDir: string = SCRAPERS_DIR): void {
  const path = scraperPathFor(DEMO_HOST, scrapersDir);
  writeExtractorYaml(path, {
    version: '1.0.0',
    host: DEMO_HOST,
    sourceUrlDefault: DEMO_URL,
    fields: {
      observed: { selector: 'p.observed', regex: null },
      expected: { selector: 'p.expected' },
      steps: { selector: 'ol.repro-steps li', multi: true },
      versionHints: { selector: 'p.version-hints', split: ';|,' },
      envHints: { selector: 'p.env-hints', split: '\\.' },
    },
  });
}

// Keep readExtractorYaml available for callers that need raw reload
export { readExtractorYaml, writeExtractorYaml };
