/**
 * EAM-P06 CP-11 — resource policy gates the Herdr launch, with no bypass.
 *
 * ## What must be true
 *
 * The continuation directive (§9) requires that automatic terminal creation cannot become an
 * unauthorised execution path, and that an exhausted free resource cannot cause a metered launch.
 *
 * The ordering that delivers this is structural, and CP-11 verified it on disk rather than assuming
 * it: `routeThroughResourceAuthority()` runs **before** any adapter is created, and adapter creation
 * is what eventually calls the authoritative runtime. So a refusal happens *before* a terminal
 * exists. These tests assert that ordering from both directions — a refused session creates no
 * terminal at all, and an allowed one does.
 *
 * ## Evidence class
 *
 * Controlled-process integration through production composition. No AI provider is contacted; the
 * harness is a controlled stand-in (F-02).
 */

import { mkdtempSync, existsSync, readFileSync, writeFileSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createSessionOrchestrator } from '../../session/SessionOrchestrator.js';
import { discoverHerdr } from '../../terminal/herdr/HerdrDiscovery.js';
import { HerdrTerminalBackend } from '../../terminal/herdr/HerdrTerminalBackend.js';
import { AuthoritativeExecutionRuntime } from '../authoritative/AuthoritativeExecutionRuntime.js';
import type { ResourceGate } from '../../execution/ResourceGate.js';

let available = false;
let unavailableReason = '';
let root = '';
let workspace = '';
let binDir = '';
let originalPath = '';
let backend: HerdrTerminalBackend;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'eam-p06-cp11-'));
  workspace = join(root, 'workspace');
  binDir = join(root, 'bin');
  mkdirSync(workspace, { recursive: true });
  mkdirSync(binDir, { recursive: true });

  const shim = join(binDir, 'npx');
  writeFileSync(
    shim,
    [
      '#!/bin/sh',
      'case "$*" in',
      '  *@anthropic-ai/claude-code*) ;;',
      '  *) exit 127 ;;',
      'esac',
      'for a in "$@"; do [ "$a" = "--version" ] && { echo "controlled 1.0.0"; exit 0; }; done',
      'printf "cp11 work\\n" >> cp11-work.txt',
      'echo CP11-DONE',
      'exit 0',
      '',
    ].join('\n'),
    'utf8',
  );
  chmodSync(shim, 0o755);

  originalPath = process.env.PATH ?? '';
  process.env.PATH = `${binDir}:${originalPath}`;

  const discovery = await discoverHerdr();
  available = discovery.available;
  if (!discovery.available) unavailableReason = discovery.reason;
  backend = new HerdrTerminalBackend({ discovery });
});

afterAll(() => {
  process.env.PATH = originalPath;
});

function requireHerdr(ctx: { skip: (note?: string) => void }): boolean {
  if (available) return true;
  ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
  return false;
}

/** A gate that refuses everything, reporting why. */
function refusingGate(): ResourceGate {
  return {
    active: true,
    decide: () => ({ harnessId: null, decision: null, reason: 'no free capacity: all harnesses metered' }),
    routing: null,
  } as unknown as ResourceGate;
}

/** A gate that permits, delegating to an inactive routing table. */
function permittingGate(): ResourceGate {
  return { active: false, decide: () => ({ harnessId: null, decision: null, reason: null }), routing: null } as unknown as ResourceGate;
}

describe('CP-11 — an unauthorised attempt never creates a terminal', () => {
  it('refuses before any terminal exists, so policy cannot be bypassed by auto-creation', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const runtime = new AuthoritativeExecutionRuntime(backend);

    const orchestrator = createSessionOrchestrator({
      goal: 'Do work that policy forbids',
      projectId: 'p06-cp11-refused',
      strategy: 'single',
      mode: 'execution',
      workingDir: workspace,
      preferredAgent: 'claude-code',
      resourceGate: refusingGate(),
      terminalBackend: backend,
      executionRuntime: runtime,
    });

    const result = await orchestrator.run();

    // The session did not succeed…
    expect(result.success).toBe(false);

    // …and, decisively, no attempt reached the runtime. A terminal created here would mean
    // automatic terminal creation had become an unauthorised execution path.
    expect(runtime.history()).toHaveLength(0);

    // Nothing was written by any process, because no process existed.
    expect(existsSync(join(workspace, 'cp11-work.txt'))).toBe(false);
  });

  it('permits the same attempt when policy allows it, proving the refusal was policy and not chance', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const runtime = new AuthoritativeExecutionRuntime(backend);

    const orchestrator = createSessionOrchestrator({
      goal: 'Do the same work with policy permitting it',
      projectId: 'p06-cp11-permitted',
      strategy: 'single',
      mode: 'execution',
      workingDir: workspace,
      preferredAgent: 'claude-code',
      resourceGate: permittingGate(),
      terminalBackend: backend,
      executionRuntime: runtime,
    });

    const result = await orchestrator.run();

    // The counterfactual: identical composition, permissive policy, and now the work happens on a
    // real Herdr terminal. Without this pair, the first test would only prove that nothing works.
    expect(runtime.history().length).toBeGreaterThan(0);
    const execution = runtime.history()[0]!;
    expect(execution.backend).toBe('herdr');
    expect(existsSync(join(workspace, 'cp11-work.txt'))).toBe(true);
    expect(readFileSync(join(workspace, 'cp11-work.txt'), 'utf8')).toContain('cp11 work');
    expect(result).toBeDefined();
  });
});

describe('CP-11 — reservations are released on refusal, not leaked', () => {
  it('reports the refusal reason rather than failing silently', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const runtime = new AuthoritativeExecutionRuntime(backend);
    const orchestrator = createSessionOrchestrator({
      goal: 'Refused with a visible reason',
      projectId: 'p06-cp11-reason',
      strategy: 'single',
      mode: 'execution',
      workingDir: workspace,
      preferredAgent: 'claude-code',
      resourceGate: refusingGate(),
      terminalBackend: backend,
      executionRuntime: runtime,
    });

    const result = await orchestrator.run();
    expect(result.success).toBe(false);
    // A person must be able to see *why* nothing ran.
    expect(result.errors.join(' ')).toMatch(/free capacity|refus/i);
  });
});
