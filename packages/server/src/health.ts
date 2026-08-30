/**
 * Capability status for the UI and stage demos.
 * Reports what is live — never invents readiness.
 */

import { existsSync } from 'node:fs';
import {
  corpusRoot,
  daytonaConfigured,
  registry,
} from '@blindspot/envlab';
import { intakeCapability } from './intake.js';

export { daytonaConfigured };

export interface HealthStatus {
  ok: true;
  service: 'blindspot-http';
  brightData: {
    credentialed: boolean;
    /** Which env vars are present (names only — never values). */
    present: string[];
  };
  /**
   * Daytona sandbox credential present. Boolean only — never names beyond
   * this field, never key material, length, or endpoint detail.
   */
  daytona: {
    configured: boolean;
  };
  exercisedAxes: Array<{ id: string; label: string; fidelity: string }>;
  unexercisedAxes: Array<{ id: string; label: string }>;
  corpus: {
    present: boolean;
    root: string;
  };
  intake: {
    available: boolean;
    detail: string;
  };
  posting: {
    /** Live GitHub posts require BLINDSPOT_ALLOW_POST=1. Default is dry_run. */
    allowLivePost: boolean;
  };
}

function brightDataPresent(): { credentialed: boolean; present: string[] } {
  const keys = [
    'BRIGHTDATA_PROXY_URL',
    'BRIGHTDATA_API_KEY',
    'BRIGHTDATA_ZONE',
  ] as const;
  const present = keys.filter((k) => {
    const v = process.env[k];
    return typeof v === 'string' && v.length > 0;
  });
  return {
    credentialed: present.length > 0,
    present: [...present],
  };
}

export async function buildHealth(): Promise<HealthStatus> {
  const root = corpusRoot();
  const intake = await intakeCapability();
  const bright = brightDataPresent();

  return {
    ok: true,
    service: 'blindspot-http',
    brightData: bright,
    // Same predicate envlab uses for axis exercised flags (trim semantics).
    daytona: {
      configured: daytonaConfigured(),
    },
    exercisedAxes: registry
      .filter((a) => a.exercised)
      .map((a) => ({ id: a.id, label: a.label, fidelity: a.fidelity })),
    unexercisedAxes: registry
      .filter((a) => !a.exercised)
      .map((a) => ({ id: a.id, label: a.label })),
    corpus: {
      present: existsSync(root),
      root,
    },
    intake: {
      available: intake.available,
      detail: intake.detail,
    },
    posting: {
      allowLivePost: process.env.BLINDSPOT_ALLOW_POST === '1',
    },
  };
}
