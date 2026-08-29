import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Axis, ReproSpec, Variant } from '@blindspot/contract';
import { runMatrix } from '../../packages/envlab/dist/runner.js';
import {
  extract,
  loadExtractorConfigFromString,
} from '../../packages/intake/src/extract';
import {
  heuristicRepair,
  mangledSelectors,
} from '../../packages/intake/src/repair';
import { extractBrief } from '../../packages/ui/src/data';

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const fixtureRoot = fileURLToPath(new URL('./fixtures', import.meta.url));

function axis(id: string): Axis {
  const baseline: Variant = { id: `${id}-base`, label: `${id} base` };
  return {
    id,
    label: id,
    description: 'demo fan-out timing probe',
    fidelity: 'native',
    baseline,
    variants: [
      {
        id: `${id}-variant`,
        label: `${id} variant`,
        env: { [`BLINDSPOT_${id.toUpperCase()}`]: 'variant' },
      },
    ],
    exercised: true,
  };
}

describe('live demo adversary checks', () => {
  it('repairs the saved demo HTML deterministically without an API key', async () => {
    const [html, yaml] = await Promise.all([
      readFile(
        fileURLToPath(
          new URL(
            '../../packages/intake/fixtures/status-hashicorp-incident.html',
            import.meta.url,
          ),
        ),
        'utf8',
      ),
      readFile(
        fileURLToPath(
          new URL(
            '../../packages/intake/scrapers/status.hashicorp.com.yaml',
            import.meta.url,
          ),
        ),
        'utf8',
      ),
    ]);
    const config = loadExtractorConfigFromString(yaml);
    const broken = mangledSelectors(config);
    expect(
      extract(html, broken, {
        sourceUrl: 'https://status.hashicorp.com/demo',
        snapshotPath: 'saved-demo.html',
      }).ok,
    ).toBe(false);

    const repaired = heuristicRepair(html, broken);
    const result = extract(html, repaired, {
      sourceUrl: 'https://status.hashicorp.com/demo',
      snapshotPath: 'saved-demo.html',
      repaired: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.brief.repaired).toBe(true);
  });

  it('bounds a fetch when the peer accepts but never responds', async () => {
    const probe = spawn(
      process.execPath,
      ['--import', 'tsx', `${here}intake-hang-probe.ts`],
      {
        cwd: repoRoot,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let output = '';
    probe.stdout.on('data', (chunk) => {
      output += chunk.toString();
    });

    const outcome = await new Promise<'closed' | 'wedged'>((resolve) => {
      const deadline = setTimeout(() => {
        probe.kill('SIGKILL');
        resolve('wedged');
      }, 1_500);
      probe.on('close', () => {
        clearTimeout(deadline);
        resolve('closed');
      });
    });

    expect(outcome).toBe('closed');
    expect(output).toContain('bounded-error:');
  });

  it('does not fabricate a canned brief for an unknown URL', async () => {
    await expect(
      extractBrief('https://judge.example.invalid/issues/definitely-unknown'),
    ).rejects.toThrow();
  });

  it('does not return another source’s verdict when active state changes', async () => {
    const requested =
      'https://github.com/example/ledger/issues/842';
    await extractBrief(requested);
    await extractBrief('https://github.com/example/edgecache/issues/55');

    const matrix = await import('../../packages/ui/src/data').then((api) =>
      api.runMatrix({ reproId: requested }),
    );

    expect(matrix.verdict.kind).toBe('likely_real');
  });

  it('fans matrix environments out in parallel', async () => {
    const repro: ReproSpec = {
      id: 'slow',
      label: 'slow',
      dir: 'slow',
      expectedAxis: null,
      timeoutMs: 2_000,
    };
    const started = performance.now();
    const results = await runMatrix(repro, [axis('a'), axis('b'), axis('c')], {
      corpusDir: fixtureRoot,
    });
    const elapsedMs = performance.now() - started;

    expect(results).toHaveLength(6);
    // Six 200 ms cases take ~1.2 s serially and ~0.2 s in parallel.
    expect(elapsedMs).toBeLessThan(800);
  });

  it('kills a timed-out repro process tree so the harness can exit', async () => {
    const probe = spawn(process.execPath, [`${here}timeout-probe.mjs`], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    probe.stdout.on('data', (chunk) => {
      output += chunk.toString();
    });

    const outcome = await new Promise<'closed' | 'wedged'>((resolve) => {
      const deadline = setTimeout(() => {
        probe.kill('SIGKILL');
        resolve('wedged');
      }, 1_500);
      probe.on('close', () => {
        clearTimeout(deadline);
        resolve('closed');
      });
    });

    expect(output).toContain('"outcome":"error"');
    expect(output).toContain('Timeout after 50ms');
    expect(outcome).toBe('closed');
  });

  it('clears the previous verdict while a rerun is in flight', async () => {
    const app = await readFile(
      fileURLToPath(new URL('../../packages/ui/src/App.tsx', import.meta.url)),
      'utf8',
    );
    const rerunSetup = app.match(
      /async function onRunMatrix\(\) \{([\s\S]*?)\n\s*try \{/,
    )?.[1];

    expect(rerunSetup).toBeDefined();
    expect(rerunSetup).toContain('setResults(null)');
    expect(rerunSetup).toContain('setVerdict(null)');
  });
});
