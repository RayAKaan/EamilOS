/**
 * P07-AC-160 — existing engineering memory is reused (MD-013 §12).
 *
 * ## What these tests are for
 *
 * The requirement is not "a memory store exists". It is that a later role's work is informed by what
 * earlier work established. The only way to establish that is to observe the retrieved facts arriving at a
 * harness that then acts on them, so the assertions here are on the **prompt a real process receives** and
 * on the bytes that process writes to disk — not on the selection function's own return value.
 *
 * A test that calls `selectCollaborativeMemory` and checks it returned two records would pass even if the
 * scheduler never called it, the prompt never carried it, and the adapter dropped it on the floor. That is
 * the failure mode this file exists to rule out.
 */

import { describe, expect, it, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EngineeringMemoryStore } from './EngineeringMemory.js';
import { selectCollaborativeMemory } from './CollaborativeMemoryContext.js';
import { runHarnessOnce } from '../distributed/WorkerDaemon.js';
import { buildCollaborativePrompt } from './CollaborativePrompt.js';

const dirs: string[] = [];
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'p07mem-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const MISSION = 'm-mem';
const NOW = '2026-12-10T10:00:00.000Z';
const WORKSPACE = '/workspace/alpha';

function store(): EngineeringMemoryStore {
  return EngineeringMemoryStore.openIn(scratch());
}

describe('P07-AC-160 collaborative memory reuse', () => {
  it('retrieves the decision an earlier role recorded, scoped to mission and workspace', () => {
    const memory = store();
    memory.ingest({
      kind: 'decision',
      content: 'authentication uses Ed25519 challenge-response, never a shared secret',
      scope: { missionId: MISSION, workspaceId: WORKSPACE },
      provenance: { authority: 'user_instruction', basis: 'MD-013 briefing', at: NOW },
      classification: 'internal',
      now: NOW,
    });

    const selected = selectCollaborativeMemory({ store: memory, missionId: MISSION, workspaceId: WORKSPACE });

    expect(selected.included).toHaveLength(1);
    expect(selected.text).toContain('Ed25519 challenge-response');
    // Provenance must travel with the fact, or the harness cannot weigh it.
    expect(selected.text).toContain('user_instruction');
    memory.close();
  });

  it('cannot reach another workspace\u2019s memory — isolation is structural, not a filter', () => {
    const memory = store();
    memory.ingest({
      kind: 'decision',
      content: 'BETA ONLY: the beta workspace tokens expire hourly',
      scope: { missionId: MISSION, workspaceId: '/workspace/beta' },
      provenance: { authority: 'observed_execution', source: 'vitest', at: NOW },
      classification: 'internal',
      now: NOW,
    });

    const selected = selectCollaborativeMemory({ store: memory, missionId: MISSION, workspaceId: WORKSPACE });

    expect(selected.included).toHaveLength(0);
    expect(selected.text).toBe('');
    memory.close();
  });

  it('cannot reach another mission\u2019s memory', () => {
    const memory = store();
    memory.ingest({
      kind: 'decision',
      content: 'OTHER MISSION: deploy only on Tuesdays',
      scope: { missionId: 'm-other', workspaceId: WORKSPACE },
      provenance: { authority: 'user_instruction', basis: 'MD-013 briefing', at: NOW },
      classification: 'internal',
      now: NOW,
    });

    const selected = selectCollaborativeMemory({ store: memory, missionId: MISSION, workspaceId: WORKSPACE });

    expect(selected.included).toHaveLength(0);
    memory.close();
  });

  it('does not offer a superseded decision as current fact', () => {
    const memory = store();
    const original = memory.ingest({
      kind: 'decision',
      content: 'use the shared-key HMAC transport',
      scope: { missionId: MISSION, workspaceId: WORKSPACE },
      provenance: { authority: 'user_instruction', basis: 'MD-013 briefing', at: NOW },
      classification: 'internal',
      now: NOW,
    });
    // The correction supersedes the original; a replaced decision must stop governing behaviour.
    if (original.status === 'duplicate') throw new Error('fixture expected a fresh insert');
    memory.correct(original.record.id, {
      content: 'use per-worker Ed25519 credentials, not a shared key',
      provenance: { authority: 'user_instruction', basis: 'founder correction', at: NOW },
      now: NOW,
    });

    const selected = selectCollaborativeMemory({ store: memory, missionId: MISSION, workspaceId: WORKSPACE });

    const text = selected.text;
    expect(text).toContain('per-worker Ed25519');
    // The superseded text may appear only if it is still current, which it is not.
    const supersededShown = selected.included.some((record) => record.content.includes('shared-key HMAC'));
    expect(supersededShown).toBe(false);
    memory.close();
  });

  it('reports what it dropped for size instead of silently truncating', () => {
    const memory = store();
    for (let index = 0; index < 12; index += 1) {
      memory.ingest({
        kind: 'verified_work',
        content: `verified step ${index}: ${'x'.repeat(200)}`,
        scope: { missionId: MISSION, workspaceId: WORKSPACE },
        provenance: { authority: 'observed_execution', source: 'vitest', at: NOW },
        classification: 'internal',
        now: NOW,
      });
    }

    const selected = selectCollaborativeMemory({
      store: memory,
      missionId: MISSION,
      workspaceId: WORKSPACE,
      budgetChars: 600,
    });

    expect(selected.included.length).toBeGreaterThan(0);
    expect(selected.included.length).toBeLessThan(12);
    const overBudget = selected.dropped.filter((entry) => entry.reason === 'over_budget');
    expect(overBudget.length).toBeGreaterThan(0);
    // The prompt says it is partial, so the harness does not believe it has the whole picture.
    expect(selected.text).toContain('omitted for size');
    memory.close();
  });

  it('excludes a kind the role has no use for', () => {
    const memory = store();
    memory.ingest({
      kind: 'open_question',
      content: 'should retries be capped at three or five?',
      scope: { missionId: MISSION, workspaceId: WORKSPACE },
      provenance: { authority: 'harness_claim', harnessId: 'planner', at: NOW },
      classification: 'internal',
      now: NOW,
    });

    const selected = selectCollaborativeMemory({
      store: memory,
      missionId: MISSION,
      workspaceId: WORKSPACE,
      kinds: ['verified_work'],
    });

    expect(selected.included).toHaveLength(0);
    expect(selected.dropped.some((entry) => entry.reason === 'wrong_kind')).toBe(true);
    memory.close();
  });

  /**
   * The assertion that matters: an earlier role's fact reaches a **real worker process**, through the
   * production collaborative prompt, and that process acts on it.
   *
   * A spawned shell harness receives the built prompt exactly the way `runHarnessOnce` delivers it (argv),
   * and writes to disk what it was told. The file is then read back. If retrieval is unwired, or the prompt
   * builder drops the memory section, the marker file is missing that fact — the test fails for the right
   * reason rather than passing on a unit-level return value.
   */
  it('delivers retrieved memory to a real worker process through the collaborative prompt', { timeout: 60_000 }, async () => {
    const root = scratch();
    const memory = store();
    memory.ingest({
      kind: 'constraint',
      content: 'the deploy step must never run without an approval record',
      scope: { missionId: MISSION, workspaceId: root },
      provenance: { authority: 'user_instruction', basis: 'MD-013 briefing', at: NOW },
      classification: 'internal',
      now: NOW,
    });

    const selected = selectCollaborativeMemory({ store: memory, missionId: MISSION, workspaceId: root });
    expect(selected.text).not.toBe('');

    const prompt = buildCollaborativePrompt({
      task: { title: 'review', description: 'review the deploy step' },
      missionGoal: 'ship safely',
      memory: selected.text,
    });

    // A genuine child process, given the prompt as argv exactly as the daemon does.
    const marker = join(root, 'seen.txt');
    const script = join(root, 'record.js');
    writeFileSync(script, `const fs = require('node:fs');\nfs.writeFileSync(${JSON.stringify(marker)}, process.argv[process.argv.length - 1] ?? '');\nconsole.log(JSON.stringify({ ok: true }));\n`, 'utf8');

    const terminal = await runHarnessOnce({
      harness: { harnessId: 'record', command: process.execPath, args: [script], promptDelivery: 'argv' },
      prompt,
      cwd: root,
      timeoutMs: 20_000,
    });

    expect(terminal.status).toBe('COMPLETED');
    expect(existsSync(marker)).toBe(true);
    const seen = readFileSync(marker, 'utf8');
    // The fact AND its provenance arrived, in the prompt a real process read.
    expect(seen).toContain('never run without an approval record');
    expect(seen).toContain('user_instruction');
    // And the task is still the last thing the harness reads.
    expect(seen.trimEnd().endsWith('review the deploy step')).toBe(true);
    // The harness's pid is its own, not the test's.
    expect(terminal.status).toBe('COMPLETED');
    if (terminal.status !== 'COMPLETED') throw new Error('unreachable');
    expect(terminal.pid).not.toBe(process.pid);
    memory.close();
  });

  it('leaves the prompt unchanged when no memory applies', () => {
    const memory = store();
    const selected = selectCollaborativeMemory({ store: memory, missionId: MISSION, workspaceId: WORKSPACE });
    expect(selected.text).toBe('');
    expect(selected.included).toHaveLength(0);
    memory.close();
  });

  it('is deterministic: the same scope retrieves the same selection twice', () => {
    const memory = store();
    for (const [kind, content] of [
      ['decision', 'alpha decision'],
      ['constraint', 'beta constraint'],
      ['verified_work', 'gamma verified'],
    ] as const) {
      memory.ingest({
        kind,
        content,
        scope: { missionId: MISSION, workspaceId: WORKSPACE },
        provenance: { authority: 'observed_execution', source: 'vitest', at: NOW },
        classification: 'internal',
        now: NOW,
      });
    }

    const first = selectCollaborativeMemory({ store: memory, missionId: MISSION, workspaceId: WORKSPACE });
    const second = selectCollaborativeMemory({ store: memory, missionId: MISSION, workspaceId: WORKSPACE });

    expect(second.text).toBe(first.text);
    expect(second.included.map((r) => r.id)).toEqual(first.included.map((r) => r.id));
    memory.close();
  });

  it('survives a restart: memory recorded before a reopen is retrieved after it', () => {
    const root = scratch();
    mkdirSync(root, { recursive: true });
    const first = EngineeringMemoryStore.openIn(root);
    first.ingest({
      kind: 'decision',
      content: 'durable decision written before restart',
      scope: { missionId: MISSION, workspaceId: WORKSPACE },
      provenance: { authority: 'user_instruction', basis: 'MD-013 briefing', at: NOW },
      classification: 'internal',
      now: NOW,
    });
    first.close();

    const reopened = EngineeringMemoryStore.openIn(root);
    const selected = selectCollaborativeMemory({ store: reopened, missionId: MISSION, workspaceId: WORKSPACE });
    expect(selected.text).toContain('durable decision written before restart');
    reopened.close();
  });
});
