import { describe, expect, it } from 'vitest';
import { UNIVERSAL_AGENT_CATALOG } from './catalog.js';
import { createLaunchContract } from './AgentLaunchContract.js';
import type { AgentRequest } from '../types.js';

/**
 * EAM-P03 CAT-01 — counterfactual regression.
 *
 * Against the Phase 02 baseline (b1d97a3) this suite fails for all six harnesses:
 * `createLaunchContract()` produced `args: []` and `headless: false` for every one of
 * them, because the universal catalog carried no `runArgs`. The harnesses were marked
 * `production` in the catalog and could not be invoked non-interactively at all.
 *
 * Every expectation below is taken from official documentation recorded in
 * docs/programme/phase-03/HARNESS-CATALOG-AUDIT.md §5. None is invented here.
 */

const request = (prompt: string): AgentRequest => ({
  id: 'exec-1',
  prompt,
  mode: 'execution',
  workingDir: '/tmp/ws',
}) as AgentRequest;

const launchFor = (id: string, prompt: string) => {
  const definition = UNIVERSAL_AGENT_CATALOG.find((entry) => entry.id === id);
  if (!definition) throw new Error(`catalog entry missing: ${id}`);
  return createLaunchContract(definition, request(prompt), undefined);
};

describe('EAM-P03 CAT-01: catalog invocations match official documentation', () => {
  // harness id → documented non-interactive prefix
  const DOCUMENTED: Array<[string, string, string[]]> = [
    ['claude-code', 'claude -p <prompt>', ['-p']],
    ['codex-cli', 'codex exec <prompt>', ['exec']],
    ['gemini-cli', 'gemini -p <prompt>', ['-p']],
    ['opencode', 'opencode run <prompt>', ['run']],
    ['aider', 'aider --message <prompt>', ['--message']],
    ['goose', 'goose run -t <prompt>', ['run', '-t']],
  ];

  for (const [id, documented, prefix] of DOCUMENTED) {
    it(`${id} constructs the documented form: ${documented}`, () => {
      const launch = launchFor(id, 'fix the failing test');
      expect(launch.args).toEqual([...prefix, 'fix the failing test']);
      expect(launch.headless).toBe(true);
      // The prompt is delivered as an argument, so nothing depends on a TUI.
      expect(launch.promptDelivery).toBe('argv');
    });
  }

  it('the executable is the documented binary, not an npx shim', () => {
    // definitions.ts wrapped several of these in `npx --yes <package>`, which
    // resolves the package rather than the user's installed harness.
    expect(launchFor('claude-code', 'x').executable).toBe('claude');
    expect(launchFor('codex-cli', 'x').executable).toBe('codex');
    expect(launchFor('gemini-cli', 'x').executable).toBe('gemini');
    expect(launchFor('goose', 'x').executable).toBe('goose');
  });

  it('a prompt with shell metacharacters stays a single argv element', () => {
    const hostile = 'summarise; rm -rf / && echo $(whoami)';
    const launch = launchFor('claude-code', hostile);
    expect(launch.args).toEqual(['-p', hostile]);
    expect(launch.args.filter((arg) => arg === hostile)).toHaveLength(1);
  });

  it('a multi-line prompt is not split', () => {
    const multiline = 'line one\nline two\nline three';
    expect(launchFor('codex-cli', multiline).args).toEqual(['exec', multiline]);
  });

  it('a unicode prompt survives unchanged', () => {
    const unicode = '修正してください — исправь ошибку — 🛠';
    expect(launchFor('gemini-cli', unicode).args).toEqual(['-p', unicode]);
  });

  it('every entry claiming production status can actually be invoked non-interactively', () => {
    const production = UNIVERSAL_AGENT_CATALOG.filter(
      (entry) => entry.integrationStatus === 'production',
    );
    expect(production.length).toBeGreaterThan(0);
    for (const entry of production) {
      const launch = launchFor(entry.id, 'do work');
      expect(launch.args.length).toBeGreaterThan(0);
      expect(launch.headless).toBe(true);
    }
  });

  it('no catalog entry claims headless without an invocation', () => {
    // CAT-02 follow-on: headless is derived from runArgs, so this cannot drift.
    for (const entry of UNIVERSAL_AGENT_CATALOG) {
      if (entry.capabilities.headless && !entry.runArgs) {
        throw new Error(`${entry.id} claims headless but has no runArgs`);
      }
    }
        expect(true).toBe(true);
  });
});
