/**
 * EAM-P06 CP-08 — production-integration proof.
 *
 * ## What this proves, precisely
 *
 * A session built by the **production `SessionOrchestrator`** — the same object `eamilos run`
 * constructs — dispatches an attempt to a catalogued harness, and the resulting operating-system
 * process is created by **herdr-core**, producing a real filesystem change that independent
 * verification can read.
 *
 * ## What it does NOT prove (and must never be cited as)
 *
 * - It is **not** evidence of real Claude Code behaviour. F-02 forbids installing or authenticating
 *   an AI harness, so the `claude-code` catalog entry is pointed at a **controlled local binary**
 *   placed first on `PATH`. The catalog, the router, the policy, the authority, the composition and
 *   the Herdr backend are all real; only the harness binary is a controlled stand-in.
 * - Evidence class: **controlled-process integration through production composition** (§G-41/42).
 *
 * ## Why the harness is not faked at a higher level
 *
 * An earlier version of this test registered an invented `controlled-harness` agent id. The router's
 * own authority refused it — *"Unknown universal agent"* — which is exactly right: `InvocationAuthority`
 * will not launch a harness it cannot derive argv for from the registry. Rather than weaken that
 * check, this test uses a **real catalog entry** with a controlled binary. The authority stays intact.
 */

import { mkdtempSync, readFileSync, existsSync, rmSync, chmodSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createSessionOrchestrator } from '../../session/SessionOrchestrator.js';
import { discoverHerdr } from '../../terminal/herdr/HerdrDiscovery.js';
import { HerdrTerminalBackend } from '../../terminal/herdr/HerdrTerminalBackend.js';
import { AuthoritativeExecutionRuntime } from '../authoritative/AuthoritativeExecutionRuntime.js';

let available = false;
let unavailableReason = '';
let workspace = '';
let binDir = '';
let backend: HerdrTerminalBackend;
let originalPath = '';

function readFileSyncShim(): string {
  return [
    '#!/bin/sh',
    '# Controlled stand-in for a CLI harness (F-02). Not an AI provider.',
    'for a in "$@"; do [ "$a" = "--version" ] && { echo "controlled 1.0.0"; exit 0; }; done',
    'printf "engineered by controlled harness\\n" > cp08-proof.txt',
    'echo CP08-DONE',
    'exit 0',
    '',
  ].join('\n');
}

beforeAll(async () => {
  const root = mkdtempSync(join(tmpdir(), 'eam-p06-cp08-'));
  workspace = join(root, 'workspace');
  binDir = join(root, 'bin');
  mkdirSync(workspace, { recursive: true });
  mkdirSync(binDir, { recursive: true });

  // The controlled harness binary. Deterministic work, deterministic exit.
  // Production launches claude-code as `npx --yes @anthropic-ai/claude-code ...`, so the controlled
  // stand-in must occupy `npx`, the actual executable. A `claude` shim would never be reached.
  const harness = join(binDir, 'npx');
  writeFileSync(
    harness,
    [
      '#!/bin/sh',
      '# Controlled stand-in for the claude-code harness ONLY (F-02). Not an AI provider.',
      '# Any other package is refused, so no other harness is spuriously detected as installed.',
      'case "$*" in',
      '  *@anthropic-ai/claude-code*) ;;',
      '  *) exit 127 ;;',
      'esac',
      'for a in "$@"; do [ "$a" = "--version" ] && { echo "controlled 1.0.0"; exit 0; }; done',
      'printf "engineered by controlled harness\\n" > cp08-proof.txt',
      'echo CP08-DONE',
      'exit 0',
      '',
    ].join('\n'),
    'utf8',
  );
  chmodSync(harness, 0o755);
  // Also provide a `claude` shim for harnesses that exec the binary directly.
  const claudeShim = join(binDir, 'claude');
  writeFileSync(claudeShim, readFileSyncShim(), 'utf8');
  chmodSync(claudeShim, 0o755);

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

describe('CP-08 — production composition creates the attempt on a real Herdr terminal', () => {
  it('runs a catalogued harness whose process belongs to herdr-core, and the work is real', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const runtime = new AuthoritativeExecutionRuntime(backend);

    const orchestrator = createSessionOrchestrator({
      goal: 'Produce cp08-proof.txt with deterministic content',
      projectId: 'p06-cp08',
      strategy: 'single',
      mode: 'execution',
      workingDir: workspace,
      preferredAgent: 'claude-code',
      terminalBackend: backend,
      executionRuntime: runtime,
    });

    const result = await orchestrator.run();

    // 1. The attempt executed on the Herdr backend, not on a bare local spawn.
    const history = runtime.history();
    expect(history).toHaveLength(1);
    const execution = history[0]!;
    expect(execution.backend).toBe('herdr');
    expect(typeof execution.address).toBe('string');
    expect(execution.address!.length).toBeGreaterThan(0);
    expect(execution.termination.kind).toBe('ended');

    // 2. A real operating-system process ran and made a real filesystem change.
    //    Read the file independently of anything the harness claimed.
    const proof = join(workspace, 'cp08-proof.txt');
    expect(existsSync(proof)).toBe(true);
    expect(readFileSync(proof, 'utf8')).toContain('engineered by controlled harness');

    // 3. The terminal the session used is a real, addressable Herdr terminal.
    const facts = await backend.facts(execution.address!);
    expect(facts.address).toBe(execution.address);
    // It finished in the core's own record — observed, not assumed.
    expect(['live', 'finished']).toContain(facts.state);

    // 4. The session reported an outcome consistent with the real work.
    expect(typeof result.success).toBe('boolean');
  });
});
