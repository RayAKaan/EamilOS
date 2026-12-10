/**
 * EAM-P06 CP-08 — false-success rejection.
 *
 * ## The defect this locks down (P06-D-08)
 *
 * Composing the Herdr backend surfaced a real bug in the inherited response mapper:
 * `terminalMessageToAgentResponse` decided success by inspecting `exitCode` only. When a launch was
 * **refused** — no process was ever created — there was no exit code, so the session reported
 * `success: true` for an attempt that never ran.
 *
 * That is the precise failure the continuation directive forbids (§AL: false completion; §G-35: a
 * successful no-op). These tests assert the mapping directly, with no backend required, so the
 * guard holds even where Herdr is absent.
 */

import { describe, expect, it } from 'vitest';

import { terminalMessageToAgentResponse } from '../../agents/AgentFactory.js';
import type { TerminalMessage } from '../../../multi-agent/agents/BaseAgent.js';

function message(metadata: Record<string, unknown>, content = '', raw = ''): TerminalMessage {
  return { id: 'm1', timestamp: Date.now(), content, raw, metadata } as TerminalMessage;
}

describe('a refused launch is never a success', () => {
  it('reports failure when the backend refused to start the attempt', () => {
    const response = terminalMessageToAgentResponse(
      'claude-code',
      message({ refusal: 'backend_unavailable' }, 'claude-code could not start: no core'),
      Date.now(),
      [],
    );
    expect(response.success).toBe(false);
    expect(response.error).toMatch(/could not start/);
    // An unavailable backend is not a crash; it is an absent capability.
    expect(response.errorType).toBe('not_installed');
  });

  it('reports failure when the launch was rejected, even with a non-empty message', () => {
    const response = terminalMessageToAgentResponse(
      'claude-code',
      message({ refusal: 'launch_rejected' }, 'cannot start "--yes": No such file or directory'),
      Date.now(),
      [],
    );
    expect(response.success).toBe(false);
    expect(response.errorType).toBe('crash');
  });

  it('reports failure when termination could not be established', () => {
    const response = terminalMessageToAgentResponse(
      'claude-code',
      // Content must not match the inherited FAILURE_PATTERNS, or the test would pass for
      // the wrong reason — the point is that the *termination* guard catches it.
      message({ termination: { kind: 'unknown', why: 'no finish record' } }, 'partial output'),
      Date.now(),
      [],
    );
    // Output arrived, and it still is not a completed run.
    expect(response.success).toBe(false);
    expect(response.error).toMatch(/Termination was not established/);
  });

  it('still reports a genuine success when a process ran and exited 0', () => {
    const response = terminalMessageToAgentResponse(
      'claude-code',
      message({ exitCode: 0, termination: { kind: 'ended' } }, 'done'),
      Date.now(),
      [],
    );
    expect(response.success).toBe(true);
  });

  it('still reports a genuine failure on a non-zero exit', () => {
    const response = terminalMessageToAgentResponse(
      'claude-code',
      message({ exitCode: 1, termination: { kind: 'ended' } }, 'failed'),
      Date.now(),
      [],
    );
    expect(response.success).toBe(false);
  });
});
