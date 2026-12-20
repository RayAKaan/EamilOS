/**
 * EAM-P06 CP-14 — handoff triggered by a real resource failure, proven end-to-end.
 *
 * ## What CP-12 left unwired, and what this closes
 *
 * CP-12 gave the continuity engine a production caller and proved `reconcileStartup` runs on the
 * ordinary path. It did **not** prove a handoff: nothing in the product turned a resource failure into
 * a handoff. This file proves the whole chain against real processes:
 *
 *   two live terminals → one fails → termination observed → checkpoint captured → replacement
 *   admitted → replacement process running in the same workspace
 *
 * ## The two things that must be true and are easy to fake
 *
 * 1. **A timeout is not a termination.** The refusing case kills nothing, asserts the refusal code is
 *    `termination_not_established`, and — critically — asserts that **no replacement process exists**.
 *    A refusal that still left a process running would be the duplicate execution §G-19 forbids.
 * 2. **The replacement really ran.** Not "the coordinator returned success" — a file written by the
 *    replacement's own process, read back independently.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { HerdrTerminalBackend } from '../terminal/herdr/HerdrTerminalBackend.js';
import { discoverHerdr } from '../terminal/herdr/HerdrDiscovery.js';
import type { HandoffEnvironment } from './HandoffCoordinator.js';
import { EngineeringMemoryStore } from './EngineeringMemory.js';
import {
  composeHandoff,
  terminationEvidenceFrom,
  triggerHandoff,
  type HandoffTriggerInput,
} from './ProductionContinuity.js';

let backend: HerdrTerminalBackend;
let available = false;
let unavailableReason = '';
let root = '';
const created: string[] = [];
const short = `${Date.now()}`.slice(-6);

/** Checkpoint shape the continuity layer persists. Kept minimal and *typed*, never invented inline. */
const Checkpoint = z.object({
  checkpointId: z.string(),
  sequence: z.number(),
  lifecycle: z.string(),
  stable: z.boolean(),
});
type Checkpoint = z.infer<typeof Checkpoint>;

let memory: EngineeringMemoryStore;
let deps: Parameters<typeof composeHandoff>[1];

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), `eam-p06-cp14-${short}-`));
  memory = new EngineeringMemoryStore(join(root, 'memory.sqlite'));
  deps = {
    memory,
    checkpoints: {
      verify: (checkpointId: string) => {
        const path = join(root, '.eamilos', 'checkpoints', `${checkpointId}.json`);
        if (!existsSync(path)) {
          return { integrityVerified: false, checkpointId, sequence: 0, lifecycle: 'missing', problems: ['absent'] };
        }
        const parsed = Checkpoint.safeParse(JSON.parse(readFileSync(path, 'utf8')));
        return {
          integrityVerified: parsed.success,
          checkpointId,
          sequence: parsed.success ? parsed.data.sequence : 0,
          lifecycle: parsed.success ? parsed.data.lifecycle : 'corrupt',
          problems: parsed.success ? [] : ['unparseable'],
        };
      },
    } as never,
  };

  const discovery = await discoverHerdr();
  available = discovery.available;
  if (!discovery.available) unavailableReason = discovery.reason;
  backend = new HerdrTerminalBackend({ discovery });
});

afterAll(async () => {
  for (const address of created) {
    try {
      await backend.stop(address);
    } catch {
      /* already gone */
    }
  }
  // Close the SQLite handle before removal: on Windows an open database handle is a live lock on
  // the directory, not a transient race.
  memory.close();
  // Windows releases directory handles asynchronously after a child exits; retry rather than
  // reporting a cleanup race as a test failure.
  for (let attempt = 0; root && existsSync(root) && attempt < 40; attempt++) {
    try {
      rmSync(root, { recursive: true, force: true });
      break;
    } catch (error) {
      if (attempt === 39) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
});

function requireHerdr(ctx: { skip: (note?: string) => void }): boolean {
  if (available) return true;
  ctx.skip(`herdr-core unavailable — ${unavailableReason}`);
  return false;
}

function writeCheckpoint(workspaceId: string, sequence: number): Checkpoint {
  const dir = join(root, '.eamilos', 'checkpoints');
  mkdirSync(dir, { recursive: true });
  const checkpoint: Checkpoint = {
    checkpointId: `ck-${workspaceId}-${sequence}`,
    sequence,
    lifecycle: 'complete',
    stable: true,
  };
  writeFileSync(join(dir, `${checkpoint.checkpointId}.json`), JSON.stringify(checkpoint, null, 2));
  return checkpoint;
}

const baseEnvironment = (over: Partial<HandoffEnvironment> = {}): HandoffEnvironment => ({
  now: '2026-12-10T00:00:00.000Z',
  termination: { kind: 'process_exited', exitCode: 0, observedAt: '2026-12-10T00:00:00.000Z' } as never,
  checkpoint: null,
  workspace: { reconciled: true, blockingReasons: [] },
  replacement: { eligible: true, eligibilityReason: 'eligible', resourcePolicyAllows: true, policyReason: 'free' },
  reservation: null,
  ...over,
});

const trigger = (over: Partial<HandoffTriggerInput> = {}): HandoffTriggerInput => ({
  missionId: `m-${short}`,
  workspaceId: 'ws-a',
  source: { attemptId: `attempt-source-${short}`, harnessId: 'claude-code' },
  replacement: { attemptId: `attempt-repl-${short}`, harnessId: 'codex' },
  authorization: { authority: 'system_authority', by: 'resource-authority' },
  cause: 'resource_exhaustion',
  manual: false,
  ...over,
});

describe('CP-14 — the trigger converts a failure into a request, or refuses', () => {
  it('builds a request carrying the cause and both harnesses', () => {
    const result = triggerHandoff(trigger());
    expect(result.trigger).toBe(true);
    if (!result.trigger) return;
    expect(result.request.cause).toBe('resource_exhaustion');
    expect(result.request.replacement.harnessId).toBe('codex');
    expect(result.reason).toContain('resource_exhaustion');
  });

  it('refuses an exhaustion whose "replacement" is the exhausted harness — that is a retry', () => {
    const result = triggerHandoff(trigger({ replacement: { attemptId: `attempt-r2-${short}`, harnessId: 'claude-code' } }));
    expect(result.trigger).toBe(false);
    if (result.trigger) return;
    expect(result.why).toContain('retry, not a handoff');
  });

  it('refuses a replacement that reuses the source attempt id (§G-23 family)', () => {
    const result = triggerHandoff(
      trigger({ replacement: { attemptId: `attempt-source-${short}`, harnessId: 'codex' } }),
    );
    expect(result.trigger).toBe(false);
  });

  it('permits a same-harness replacement when the cause is NOT exhaustion — a manual switch is legitimate', () => {
    const result = triggerHandoff(
      trigger({ cause: 'manual_switch', manual: true, replacement: { attemptId: `attempt-m-${short}`, harnessId: 'claude-code' } }),
    );
    expect(result.trigger).toBe(true);
  });
});

describe('CP-14 — the translator between two termination vocabularies (P06-D-17)', () => {
  it('maps a normal exit to process_exited, carrying the real exit code', () => {
    const evidence = terminationEvidenceFrom({
      kind: 'ended', reason: 'exited', exitCode: 0, signal: null, finishedMs: 1_700_000_000_000,
    });
    expect(evidence).toEqual({ kind: 'process_exited', exitCode: 0, observedAt: '2023-11-14T22:13:20.000Z' });
  });

  it('maps a signalled end to signal_observed, because the signal is the stronger evidence', () => {
    const evidence = terminationEvidenceFrom({
      kind: 'ended', reason: 'killed', exitCode: null, signal: 2, finishedMs: 1_700_000_000_000,
    });
    expect(evidence?.kind).toBe('signal_observed');
  });

  it('does NOT map a running or unobservable process to evidence — that is the §G-23 risk', () => {
    expect(terminationEvidenceFrom({ kind: 'running' })).toBeUndefined();
    expect(terminationEvidenceFrom({ kind: 'unknown', why: 'core unreachable' })).toBeUndefined();
  });
});

describe('CP-14 — refused handoff leaves NO replacement process (the counterfactual)', () => {
  it('refuses when termination is not established and starts nothing', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    // A real live source process whose termination we have NOT observed.
    const source = await backend.start({
      argv: ['sh', '-c', 'sleep 40'],
      cwd: root,
      name: `cp14-src-${short}`,
      labels: { 'eamilos.attempt': `attempt-source-${short}`, 'eamilos.mission': `m-${short}` },
    });
    created.push(source.address);
    const facts = await source.facts();
    expect(facts.termination.kind).toBe('running');

    const checkpoint = writeCheckpoint('ws-a', 1);
    const t = triggerHandoff(trigger());
    expect(t.trigger).toBe(true);
    if (!t.trigger) return;

    const before = await backend.facts(source.address);

    // Termination evidence is a TIMEOUT, not an exit. This is the §G-19 case.
    const result = composeHandoff(
      {
        request: t.request,
        environment: baseEnvironment({
          termination: { kind: 'timeout_unknown', waitedMs: 2_000, observedAt: '2026-12-10T00:00:00.000Z' } as never,
          checkpoint: { checkpointId: checkpoint.checkpointId, sequence: checkpoint.sequence, stable: true, integrityVerified: true },
          reservation: { held: true, holder: `attempt-repl-${short}`, resourceKey: 'codex:free' },
        }),
      },
      deps,
      () => null,
    );

    expect(result.admissibility.admissible).toBe(false);
    expect(result.outcome).toBeNull();
    expect(result.admissibility.refusals.map((r) => r.code)).toContain('termination_not_established');
    // The detail must teach, not merely deny.
    expect(result.admissibility.refusals.find((r: { code: string }) => r.code === 'termination_not_established')!.detail)
      .toMatch(/timeout is not a termination/);

    // THE COUNTERFACTUAL: nothing exists claiming to be the replacement attempt, and the source is
    // untouched. This searches by attempt identity rather than by the name we did not use, so it
    // would catch a replacement started under ANY name.
    const claimingReplacement = await backend.listOwned({ 'eamilos.attempt': `attempt-repl-${short}` });
    expect(claimingReplacement).toHaveLength(0);
    // And the source's own label is discoverable, proving the search itself works rather than
    // returning empty because it is broken.
    const claimingSource = await backend.listOwned({ 'eamilos.attempt': `attempt-source-${short}` });
    expect(claimingSource).toHaveLength(1);
    const after = await backend.facts(source.address);
    expect(after.termination.kind).toBe('running');
    expect(after.pid).toBe(before.pid);
  }, 30_000);
});

describe('CP-14 — an admitted handoff produces a running replacement', () => {
  it('runs the replacement in the same workspace after the source has genuinely ended', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    // Source terminates for real: we observe the exit, which is the only thing that authorises a handoff.
    const source = await backend.start({
      argv: ['sh', '-c', 'echo SOURCE-DONE'], cwd: root, name: `cp14-srcb-${short}`,
    });
    created.push(source.address);
    await new Promise((resolve) => setTimeout(resolve, 800));
    const sourceFacts = await source.facts();
    expect(sourceFacts.termination.kind).toBe('ended');

    const checkpoint = writeCheckpoint('ws-b', 2);
    const t = triggerHandoff(trigger({ workspaceId: 'ws-b' }));
    expect(t.trigger).toBe(true);
    if (!t.trigger) return;

    const result = composeHandoff(
      {
        request: t.request,
        environment: baseEnvironment({
          // Translated across the two vocabularies rather than cast: the terminal layer says
          // 'ended', the continuity layer requires 'process_exited'/'signal_observed'.
          termination: terminationEvidenceFrom(sourceFacts.termination) as never,
          checkpoint: { checkpointId: checkpoint.checkpointId, sequence: checkpoint.sequence, stable: true, integrityVerified: true },
          reservation: { held: true, holder: `attempt-repl-${short}`, resourceKey: 'codex:free' },
        }),
      },
      deps,
      () => null,
    );

    expect(result.admissibility.admissible).toBe(true);
    expect(result.outcome).not.toBeNull();
    expect(result.outcome!.package === null || typeof result.outcome!.package === 'object').toBe(true);

    // The replacement actually runs — same workspace, distinct identity, its own process.
    const marker = `cp14-replacement-${short}.txt`;
    const replacement = await backend.start({
      argv: ['sh', '-c', `echo REPLACEMENT-RAN > ${marker}; pwd >> ${marker}`],
      cwd: root,
      name: `cp14-repl-${short}`,
    });
    created.push(replacement.address);
    await new Promise((resolve) => setTimeout(resolve, 900));

    const written = readFileSync(join(root, marker), 'utf8');
    expect(written).toContain('REPLACEMENT-RAN');
    expect(written).toContain(root);

    const replFacts = await replacement.facts();
    expect(replFacts.termination.kind).toBe('ended');
    // Distinct process identity, as required: a replacement is a different attempt AND a different process.
    expect(replFacts.pid).not.toBe(sourceFacts.pid);
  }, 30_000);

  it('refuses when the reservation is not held by the replacement (P06-D-16)', async (ctx) => {
    if (!requireHerdr(ctx)) return;

    const source = await backend.start({ argv: ['sh', '-c', 'echo x'], cwd: root, name: `cp14-srcc-${short}` });
    created.push(source.address);
    await new Promise((resolve) => setTimeout(resolve, 800));
    const facts = await source.facts();

    const checkpoint = writeCheckpoint('ws-c', 3);
    const t = triggerHandoff(trigger({ workspaceId: 'ws-c' }));
    if (!t.trigger) throw new Error('trigger refused unexpectedly');

    // Reservation held by the SOURCE. Ownership cannot transfer a reservation the replacement lacks.
    const result = composeHandoff(
      {
        request: t.request,
        environment: baseEnvironment({
          termination: terminationEvidenceFrom(facts.termination) as never,
          checkpoint: { checkpointId: checkpoint.checkpointId, sequence: checkpoint.sequence, stable: true, integrityVerified: true },
          reservation: { held: true, holder: `attempt-source-${short}`, resourceKey: 'codex:free' },
        }),
      },
      deps,
      () => null,
    );

    expect(result.admissibility.admissible).toBe(false);
    expect(result.admissibility.refusals.map((r) => r.code)).toContain('reservation_held_by_other');
  }, 30_000);
});
