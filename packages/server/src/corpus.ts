/**
 * Corpus catalogue for the HTTP layer.
 *
 * A repro is a directory under corpus/ with an executable run.sh.
 * We refuse to run unknown ids rather than spawning harness errors and
 * returning a 200 not_proven that looks like a real analysis.
 */

import { accessSync, constants, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ReproSpec } from '@blindspot/contract';
import { corpusRoot, defaultReproSpec } from '@blindspot/envlab';

function hasExecutableRunSh(dir: string): boolean {
  const script = join(dir, 'run.sh');
  try {
    accessSync(script, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Sorted list of corpus repro ids that can actually be executed. */
export function listKnownReproIds(): string[] {
  const root = corpusRoot();
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch {
    return [];
  }

  const ids: string[] = [];
  for (const name of entries) {
    if (name.startsWith('.')) continue;
    const full = join(root, name);
    try {
      if (!statSync(full).isDirectory()) continue;
    } catch {
      continue;
    }
    if (hasExecutableRunSh(full)) ids.push(name);
  }
  return ids.sort();
}

/** Full ReproSpec list for GET /api/repros (id, label, expectedAxis, …). */
export function listCorpusRepros(): ReproSpec[] {
  return listKnownReproIds().map((id) => defaultReproSpec(id));
}

export function resolveCorpusRepro(reproId: string): ReproSpec | null {
  const id = reproId.trim();
  if (!id) return null;
  if (!listKnownReproIds().includes(id)) return null;
  return defaultReproSpec(id);
}
