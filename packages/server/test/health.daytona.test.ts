/**
 * Daytona readiness on GET /api/health — boolean only, no secret leakage.
 * Must match envlab's daytonaConfigured() trim semantics exactly.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { daytonaConfigured as envlabDaytonaConfigured } from '@blindspot/envlab';
import { buildHealth, daytonaConfigured } from '../src/health.js';

const ENV_KEY = 'DAYTONA_API_KEY';

afterEach(() => {
  delete process.env[ENV_KEY];
});

describe('daytonaConfigured', () => {
  it('is the same function as envlab (single predicate, no drift)', () => {
    expect(daytonaConfigured).toBe(envlabDaytonaConfigured);
  });

  it('is false when DAYTONA_API_KEY is unset', () => {
    delete process.env[ENV_KEY];
    expect(daytonaConfigured()).toBe(false);
  });

  it('is false when DAYTONA_API_KEY is empty string', () => {
    process.env[ENV_KEY] = '';
    expect(daytonaConfigured()).toBe(false);
  });

  it('is false when DAYTONA_API_KEY is whitespace-only (space)', () => {
    process.env[ENV_KEY] = ' ';
    expect(daytonaConfigured()).toBe(false);
  });

  it('is false when DAYTONA_API_KEY is whitespace-only (tab/newline)', () => {
    process.env[ENV_KEY] = '\t\n';
    expect(daytonaConfigured()).toBe(false);
  });

  it('is true when DAYTONA_API_KEY is a non-empty dummy (value never asserted)', () => {
    process.env[ENV_KEY] = 'dummy-not-a-real-credential';
    expect(daytonaConfigured()).toBe(true);
  });
});

describe('buildHealth().daytona', () => {
  it('reports configured:false when unset', async () => {
    delete process.env[ENV_KEY];
    const health = await buildHealth();
    expect(health.daytona).toEqual({ configured: false });
    // Backward-compatible fields still present.
    expect(health.ok).toBe(true);
    expect(health.brightData).toMatchObject({
      credentialed: expect.any(Boolean),
      present: expect.any(Array),
    });
  });

  it('reports configured:false for whitespace-only key', async () => {
    process.env[ENV_KEY] = ' \t\n';
    const health = await buildHealth();
    expect(health.daytona).toEqual({ configured: false });
  });

  it('reports configured:true with dummy env and never echoes the key', async () => {
    process.env[ENV_KEY] = 'dummy-not-a-real-credential';
    const health = await buildHealth();
    expect(health.daytona).toEqual({ configured: true });
    const serialized = JSON.stringify(health);
    expect(serialized).not.toContain('dummy-not-a-real-credential');
    expect(serialized).not.toContain(ENV_KEY);
  });
});
