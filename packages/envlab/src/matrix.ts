/**
 * CLI: run a corpus repro across all exercised axes and print the verdict.
 *
 * Usage: npm run matrix -- <reproId> [axisId ...]
 * Example: npm run matrix -- locale-sort
 */

import { axesForRepro, matrixSkipContext, registry } from './axes.js';
import { defaultReproSpec, runMatrix } from './runner.js';
import { computeVerdict } from './verdict.js';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const reproId = args[0];
  if (!reproId) {
    console.error('Usage: npm run matrix -- <reproId> [axisId ...]');
    process.exit(2);
  }
  const axisIds = args.slice(1);
  const repro = defaultReproSpec(reproId);
  const axes = axesForRepro(repro, axisIds.length > 0 ? axisIds : undefined);
  const results = await runMatrix(repro, axes);
  const verdict = computeVerdict(results, registry, matrixSkipContext(repro, axes));

  const payload = {
    reproId,
    axes: axes.map((a) => a.id),
    results: results.map((r) => ({
      axisId: r.axisId,
      variantId: r.variantId,
      isBaseline: r.isBaseline,
      outcome: r.outcome,
      exitCode: r.exitCode,
      signature: r.signature,
      durationMs: r.durationMs,
      stderr: r.stderr.slice(0, 400),
    })),
    // Full Verdict — UI renders matrix rows from verdict.evidence.
    verdict: {
      kind: verdict.kind,
      attributedAxes: verdict.attributedAxes,
      statement: verdict.statement,
      untestedAxes: verdict.untestedAxes,
      evidence: verdict.evidence,
    },
  };

  console.log(JSON.stringify(payload, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
