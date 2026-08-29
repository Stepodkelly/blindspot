#!/usr/bin/env node
/**
 * CLI: intake [url] [--simulate-break] [--fixture [path]]
 * Prints ReproBrief JSON and whether repair fired.
 */
import {
  DEMO_FIXTURE,
  DEMO_URL,
  fetchAndExtract,
  restoreDemoScraper,
} from './index.js';

function printUsage(): void {
  console.error(`Usage: intake [url] [options]

Options:
  --fixture [path]   Use local HTML fixture (default: bundled HashiCorp incident)
  --simulate-break   Mangle scraper selectors first, then repair
  --restore-scraper  Rewrite scrapers/status.hashicorp.com.yaml to v1.0.0 and exit
  --help             Show this help

Offline demo (no network):
  node dist/cli.js --fixture
  node dist/cli.js --fixture --simulate-break
`);
}

function parseArgs(argv: string[]): {
  url: string;
  fixture?: boolean | string;
  simulateBreak: boolean;
  restore: boolean;
  help: boolean;
} {
  let url = DEMO_URL;
  let fixture: boolean | string | undefined;
  let simulateBreak = false;
  let restore = false;
  let help = false;
  let urlSet = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--help' || a === '-h') {
      help = true;
      continue;
    }
    if (a === '--simulate-break') {
      simulateBreak = true;
      continue;
    }
    if (a === '--restore-scraper') {
      restore = true;
      continue;
    }
    if (a === '--fixture') {
      const n = argv[i + 1];
      if (n && !n.startsWith('--')) {
        fixture = n;
        i++;
      } else {
        fixture = true;
      }
      continue;
    }
    if (!a.startsWith('--') && !urlSet) {
      url = a;
      urlSet = true;
    }
  }

  // Demo URL defaults to fixture so venue Wi-Fi never blocks the happy path
  // unless the caller explicitly wants a live fetch (non-demo URL, no --fixture).
  if (fixture === undefined && url === DEMO_URL) {
    fixture = DEMO_FIXTURE;
  }

  return { url, fixture, simulateBreak, restore, help };
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    process.exit(0);
  }
  if (opts.restore) {
    restoreDemoScraper();
    console.log('Restored scrapers/status.hashicorp.com.yaml to v1.0.0');
    process.exit(0);
  }

  // Repeatable demos always start from the known-good scraper
  if (opts.simulateBreak || opts.fixture) {
    restoreDemoScraper();
  }

  const out = await fetchAndExtract(opts.url, {
    fixture: opts.fixture,
    simulateBreak: opts.simulateBreak,
  });

  if (out.ok) {
    console.log(
      JSON.stringify(
        {
          brief: out.brief,
          meta: {
            repairFired: Boolean(out.repair?.repaired),
            repairMethod: out.repair?.method ?? null,
            repairDetail: out.repair?.detail ?? null,
            fetchVia: out.fetch.via,
            usedPlainFetch: out.fetch.usedPlainFetch,
            fromFixture: out.fetch.fromFixture,
            snapshotPath: out.fetch.snapshotPath,
            extractorPath: out.extractorPath,
          },
        },
        null,
        2,
      ),
    );
    console.error(
      out.repair?.repaired
        ? `repair: fired (${out.repair.method}) — ${out.repair.detail}`
        : 'repair: not needed',
    );
    process.exit(0);
  }

  console.error(
    JSON.stringify(
      {
        failure: out.failure,
        repair: out.repair,
        meta: {
          fetchVia: out.fetch.via,
          snapshotPath: out.fetch.snapshotPath,
        },
      },
      null,
      2,
    ),
  );
  process.exit(1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
