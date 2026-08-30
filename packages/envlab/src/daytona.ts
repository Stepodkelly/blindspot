/**
 * Daytona sandbox backend.
 *
 * Hybrid split (deliberate, not a shortcut):
 *   local   — locale, timezone, stack, network (env / ulimit / proxy; milliseconds)
 *   daytona — libc, runtime, memory, cpu_count (need a different machine image)
 *
 * Never silently fall back from daytona → local. If DAYTONA_API_KEY is unset,
 * those axes stay exercised:false. Claiming a native musl observation from a
 * host ulimit would be the strongest lie this product exists to prevent.
 *
 * Container env is deliberately NOT derived from the host process env.
 * Host PATH/HOME (Homebrew, /Users/...) would replace the image's own
 * toolchain paths and turn native libc runs into EXIT_CANNOT_RUN noise.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Daytona, Image } from '@daytona/sdk';
import type { ContainerSpec } from '@blindspot/contract';

export function daytonaConfigured(): boolean {
  return Boolean(process.env.DAYTONA_API_KEY?.trim());
}

/**
 * Why we provision an image the way we do.
 * - libc: Alpine musl / Debian glibc comparison; libc-stack compiles C in-image.
 * - runtime: Python images stay as published (no apt/apk toolchain).
 * - generic: memory / cpu_count — image as published (resource axes only).
 */
export type ImageProvisionKind = 'libc-alpine' | 'libc-debian' | 'runtime' | 'generic';

export interface DaytonaRunRequest {
  container: ContainerSpec;
  /**
   * Already filtered by containerEnvFor — experimental overrides + LANG only.
   * Never a host cleanBaseEnv snapshot.
   */
  env: Record<string, string>;
  /** Absolute path to the corpus entry directory (contains run.sh). */
  corpusDir: string;
  timeoutMs: number;
  /**
   * Axis purpose for image layer installs. Defaults to generic (no compilers).
   * Only 'libc' adds build-base / build-essential.
   */
  provision?: 'libc' | 'runtime' | 'generic';
}

export interface DaytonaRunResponse {
  exitCode: number;
  stdout: string;
  stderr: string;
}

const REMOTE_WORK = 'workspace/blindspot-repro';

/**
 * Host OS keys that must never override the image environment.
 * Locale keys (LANG / LC_*) are NOT listed: they are valid experimental
 * overrides when present on a Variant — they just must not come from
 * process.env (containerEnvFor never reads process.env).
 */
const HOST_OS_ENV_BLOCKLIST = new Set([
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'TMPDIR',
  'TMP',
  'TEMP',
  'SHELL',
  'PWD',
  'OLDPWD',
  'SSH_AUTH_SOCK',
  'SSH_AGENT_PID',
  'DISPLAY',
  'XAUTHORITY',
  'DBUS_SESSION_BUS_ADDRESS',
  'XPC_SERVICE_NAME',
  'XPC_FLAGS',
  'TERM_SESSION_ID',
  'COLORTERM',
  'TERM',
  '__CF_USER_TEXT_ENCODING',
]);

/**
 * Credential / secret names — stripped even if a Variant somehow lists them.
 * DAYTONA_API_KEY is used only for the SDK client constructor, never envVars.
 */
const CREDENTIAL_ENV_EXACT = new Set([
  'DAYTONA_API_KEY',
  'BRIGHTDATA_PROXY_URL',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy',
  'NO_PROXY',
  'no_proxy',
]);

const CREDENTIAL_ENV_PATTERN =
  /(?:^|_)(?:API[_-]?KEY|ACCESS[_-]?KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|PRIVATE[_-]?KEY)(?:$|_)/i;

function isBlockedContainerEnvKey(key: string): boolean {
  if (HOST_OS_ENV_BLOCKLIST.has(key)) return true;
  if (CREDENTIAL_ENV_EXACT.has(key)) return true;
  if (CREDENTIAL_ENV_PATTERN.test(key)) return true;
  return false;
}

/**
 * Build the only env map allowed into a Daytona sandbox.
 *
 * Always includes LANG=C. Then copies variant experimental keys that are not
 * host-OS or credential-shaped. Does not read process.env at all — so
 * DAYTONA_API_KEY cannot enter the sandbox through this function.
 */
export function containerEnvFor(
  variantEnv?: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = { LANG: 'C' };
  if (!variantEnv) return out;
  for (const [key, value] of Object.entries(variantEnv)) {
    if (isBlockedContainerEnvKey(key)) continue;
    out[key] = value;
  }
  return out;
}

/**
 * Discriminate image provisioning from the OCI name + axis purpose.
 * Pure — safe to unit-test without the SDK.
 */
export function imageProvisionKind(
  image: string,
  purpose: 'libc' | 'runtime' | 'generic' = 'generic',
): ImageProvisionKind {
  if (purpose === 'runtime') return 'runtime';
  if (purpose === 'libc') {
    if (/alpine/i.test(image)) return 'libc-alpine';
    return 'libc-debian';
  }
  return 'generic';
}

/**
 * Resolve the Daytona image (string or declarative Image with installs).
 * Compilers only for libc provision — not for python runtime or resource axes.
 */
export function daytonaImageFor(
  spec: ContainerSpec,
  purpose: 'libc' | 'runtime' | 'generic' = 'generic',
): string | Image {
  const kind = imageProvisionKind(spec.image, purpose);
  switch (kind) {
    case 'libc-alpine':
      // musl + toolchain for in-image C compile (libc-stack corpus).
      return Image.base(spec.image).runCommands(
        'apk add --no-cache bash coreutils build-base',
      );
    case 'libc-debian':
      // glibc + toolchain. bookworm-slim has no compiler by default.
      return Image.base(spec.image).runCommands(
        'apt-get update && apt-get install -y --no-install-recommends build-essential bash coreutils && rm -rf /var/lib/apt/lists/*',
      );
    case 'runtime':
    case 'generic':
      return spec.image;
  }
}

function listFilesRecursive(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...listFilesRecursive(full));
    } else if (st.isFile()) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Run a corpus entry inside a Daytona sandbox. Always deletes the sandbox,
 * including on timeout or throw — a leaked sandbox costs real money (the
 * container equivalent of the orphaned-process bug).
 *
 * Env is applied once at create (envVars). executeCommand does not re-pass
 * env: the SDK may replace rather than merge command env, which would wipe
 * the image PATH if we ever forwarded a host base.
 */
export async function runInDaytona(req: DaytonaRunRequest): Promise<DaytonaRunResponse> {
  if (!daytonaConfigured()) {
    throw new Error('DAYTONA_API_KEY unset; daytona backend is not available');
  }

  const daytona = new Daytona({ apiKey: process.env.DAYTONA_API_KEY });
  let sandbox: Awaited<ReturnType<Daytona['create']>> | undefined;
  const purpose = req.provision ?? 'generic';
  // Defense in depth: re-filter even if a caller passed a host-derived map.
  const envVars = containerEnvFor(req.env);

  try {
    sandbox = await daytona.create(
      {
        image: daytonaImageFor(req.container, purpose),
        envVars,
        resources: req.container.resources,
        // Ephemeral: delete promptly when stopped.
        autoDeleteInterval: 0,
        autoStopInterval: 5,
      },
      { timeout: Math.max(60, Math.ceil(req.timeoutMs / 1000) + 60) },
    );

    await sandbox.fs.createFolder(REMOTE_WORK, '755');

    const files = listFilesRecursive(req.corpusDir);
    for (const local of files) {
      const rel = relative(req.corpusDir, local).replace(/\\/g, '/');
      const remote = `${REMOTE_WORK}/${rel}`;
      const parent = remote.includes('/')
        ? remote.slice(0, remote.lastIndexOf('/'))
        : REMOTE_WORK;
      if (parent !== REMOTE_WORK) {
        try {
          await sandbox.fs.createFolder(parent, '755');
        } catch {
          // may already exist
        }
      }
      await sandbox.fs.uploadFile(readFileSync(local), remote);
    }

    await sandbox.process.executeCommand(
      `chmod +x ${REMOTE_WORK}/run.sh`,
      undefined,
      undefined,
      30,
    );

    const timeoutSec = Math.max(1, Math.ceil(req.timeoutMs / 1000));
    // Omit command env: sandbox already has envVars from create; do not
    // risk a replace-semantics wipe of PATH/HOME.
    const res = await sandbox.process.executeCommand(
      `cd ${REMOTE_WORK} && ./run.sh`,
      undefined,
      undefined,
      timeoutSec,
    );

    const stdout = res.result ?? '';
    // Daytona ExecuteResponse exposes result as combined stdout; stderr may be empty.
    const stderr = '';
    return {
      exitCode: res.exitCode ?? 1,
      stdout,
      stderr,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Timeouts and process failures surface as errors with exit 99 semantics
    // at the runner layer; rethrow after cleanup in finally.
    if (/timeout|timed out/i.test(msg)) {
      return {
        exitCode: -1,
        stdout: '',
        stderr: `Timeout after ${req.timeoutMs}ms (daytona)`,
      };
    }
    return {
      exitCode: 99,
      stdout: '',
      stderr: `Daytona harness error: ${msg}`,
    };
  } finally {
    if (sandbox) {
      try {
        await sandbox.delete();
      } catch {
        // best-effort; prefer not to mask the original outcome
      }
    }
  }
}
