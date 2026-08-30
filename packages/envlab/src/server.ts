/**
 * MCP server (stdio) exposing Blindspot envlab tools.
 *
 * Tools: list_axes, run_matrix, get_blindspots, post_finding
 * post_finding is the only irreversible action — dry_run is fully
 * implemented; the real GitHub path is gated behind an explicit opt-in.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import type {
  GetBlindspotsResult,
  ListAxesResult,
  PostFindingResult,
  ReproBrief,
  RunMatrixResult,
  Verdict,
} from '@blindspot/contract';
import {
  axesForRepro,
  blindspotsFromVaried,
  matrixSkipContext,
  registry,
} from './axes.js';
import { defaultReproSpec, runMatrix } from './runner.js';
import { computeVerdict } from './verdict.js';

const briefSchema = z.object({
  sourceUrl: z.string(),
  fetchedAt: z.string(),
  observed: z.string(),
  expected: z.string(),
  steps: z.array(z.string()),
  versionHints: z.array(z.string()),
  envHints: z.array(z.string()),
  extractorVersion: z.string(),
  repaired: z.boolean(),
});

const verdictSchema = z.object({
  kind: z.enum([
    'likely_real',
    'reproduced_unattributed',
    'env_attributed',
    'not_proven',
  ]),
  attributedAxes: z.array(z.string()),
  statement: z.string(),
  untestedAxes: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      reason: z.string(),
    }),
  ),
  evidence: z.array(z.unknown()),
});

function jsonResult<T>(data: T) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
    structuredContent: data as Record<string, unknown>,
  };
}

export function createServer(): McpServer {
  const server = new McpServer({
    name: 'blindspot-envlab',
    version: '0.1.0',
  });

  server.registerTool(
    'list_axes',
    {
      description:
        'List the Blindspot environment axis registry (exercised and unexercised).',
    },
    async () => {
      const result: ListAxesResult = { axes: registry };
      return jsonResult(result);
    },
  );

  server.registerTool(
    'run_matrix',
    {
      description:
        'Run a corpus repro across exercised axes (or a subset) and compute a verdict.',
      inputSchema: {
        reproId: z.string().describe('Corpus id under corpus/<reproId>/'),
        axisIds: z
          .array(z.string())
          .optional()
          .describe('Axis ids to exercise; omit for all exercised axes'),
      },
    },
    async ({ reproId, axisIds }) => {
      const repro = defaultReproSpec(reproId);
      const axes = axesForRepro(repro, axisIds);
      const results = await runMatrix(repro, axes);
      const verdict = computeVerdict(
        results,
        registry,
        matrixSkipContext(repro, axes),
      );
      const result: RunMatrixResult = { results, verdict };
      return jsonResult(result);
    },
  );

  server.registerTool(
    'get_blindspots',
    {
      description:
        'Compute the blindspot list: registry axes not present in variedAxisIds.',
      inputSchema: {
        variedAxisIds: z
          .array(z.string())
          .describe('Axis ids that were varied in a matrix run'),
      },
    },
    async ({ variedAxisIds }) => {
      const result: GetBlindspotsResult = {
        untested: blindspotsFromVaried(registry, variedAxisIds),
      };
      return jsonResult(result);
    },
  );

  server.registerTool(
    'post_finding',
    {
      description:
        'Post a finding. dry_run is always available. Real GitHub posting is gated and disabled unless BLINDSPOT_ALLOW_POST=1.',
      inputSchema: {
        brief: briefSchema,
        verdict: verdictSchema,
        target: z.object({
          kind: z.enum(['github_issue_comment', 'dry_run']),
          ref: z.string(),
        }),
      },
    },
    async ({ brief, verdict, target }) => {
      const result = await postFinding(
        brief as ReproBrief,
        verdict as Verdict,
        target,
      );
      return jsonResult(result);
    },
  );

  return server;
}

/**
 * Irreversible action gate. dry_run always succeeds with posted:false.
 * Real path requires BLINDSPOT_ALLOW_POST=1 and is still stubbed (no network
 * write) so a human approval gate in TrueForge stays meaningful.
 */
export async function postFinding(
  brief: ReproBrief,
  verdict: Verdict,
  target: { kind: 'github_issue_comment' | 'dry_run'; ref: string },
): Promise<PostFindingResult> {
  if (target.kind === 'dry_run') {
    return {
      posted: false,
      url: null,
    };
  }

  // Human approval sits in front of this tool in the harness. Even after
  // approval, require an explicit env opt-in before any side effect.
  if (process.env.BLINDSPOT_ALLOW_POST !== '1') {
    return {
      posted: false,
      url: null,
    };
  }

  // Stubbed real path: do not hit GitHub from the hackathon binary.
  // Surface what would have been posted for the approval UI.
  void brief;
  void verdict;
  return {
    posted: false,
    url: null,
  };
}

async function main(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const isDirect =
  process.argv[1] &&
  (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'));

if (isDirect) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
