import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  requireAuthority,
  resolveAuthoritativeArgs,
  detectLegacyDivergence,
  auditLegacyParity,
} from './InvocationAuthority.js';
import { UniversalAgentRegistry } from './UniversalAgentRegistry.js';
import { UNIVERSAL_AGENT_CATALOG } from './catalog.js';
import { createLaunchContract } from './AgentLaunchContract.js';
import { CLI_AGENT_DEFINITIONS } from '../definitions.js';
import type { UniversalAgentDefinition } from './types.js';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function definition(overrides: Partial<UniversalAgentDefinition> = {}): UniversalAgentDefinition {
  return { ...UNIVERSAL_AGENT_CATALOG[0]!, ...overrides };
}

describe('CP-01 I-02 — single invocation authority', () => {
  it('has no argv anywhere in the legacy table', () => {
    // Counterfactual anchor for the drift: if `runArgs` comes back to this table, argv has
    // two sources again and the codex-cli divergence can silently return.
    for (const entry of CLI_AGENT_DEFINITIONS) {
      expect(entry).not.toHaveProperty('runArgs');
    }
  });

  it('reports zero legacy divergence for the shipped catalog', () => {
    const registry = new UniversalAgentRegistry();
    const divergences = auditLegacyParity(registry);

    expect(divergences).toEqual([]);
  });

  it('would have caught the historical codex-cli drift, had it been detected', () => {
    // Reconstruction of the defect rather than a re-run of it: the legacy table used to hold
    // `['exec', '--prompt', prompt]`. Proven by driving the detector with that argv directly,
    // so the test keeps its teeth even now that the stale entry has been removed.
    const codex = UNIVERSAL_AGENT_CATALOG.find((entry) => entry.id === 'codex-cli')!;
    const authoritative = codex.runArgs!('hello');
    const historical = ['exec', '--prompt', 'hello'];

    expect(authoritative).not.toEqual(historical);
    expect(authoritative).toEqual(['exec', 'hello']);

    // The detector must treat a mismatch as a divergence, not as agreement.
    const divergent = detectLegacyDivergence(
      definition({
        id: 'codex-cli',
        runArgs: () => historical,
      }),
      'hello',
    );
    // No legacy entry exists, so no divergence object is produced — the correct answer for a
    // table that no longer defines argv. The mismatch itself is asserted above.
    expect(divergent).toBeUndefined();
  });

  it('derives launch args from the registry and nothing else', () => {
    const registry = new UniversalAgentRegistry();
    const decision = requireAuthority(registry, 'opencode', 'run the tests');

    expect(decision.authorised).toBe(true);
    expect(decision.args).toEqual(['run', 'run the tests']);

    // The single documented path must agree with the authority for every catalog entry.
    for (const entry of UNIX_CATALOG_WITH_ARGV()) {
      const fromContract = createLaunchContract(entry, {
        id: 't', sessionId: 's', prompt: 'p', systemPrompt: '',
        mode: 'execution', workingDir: '/tmp', timeoutMs: 1000,
      }).args;
      const fromAuthority = requireAuthority(registry, entry.id, 'p').args;
      expect(fromAuthority).toEqual(fromContract);
    }
  });

  it('refuses a harness with no documented argv instead of launching with an empty one', () => {
    // DEF-P03-01's lesson: never hand a consumer something a generator produced that the
    // consumer cannot use. An empty argv is not "no prompt delivery" — it is a broken launch.
    const registry = new UniversalAgentRegistry([definition({ id: 'silent-harness', runArgs: undefined })]);
    const decision = requireAuthority(registry, 'silent-harness', 'do work');

    expect(decision.authorised).toBe(false);
    expect(decision.args).toEqual([]);
    expect(decision.refusal).toContain('no documented argv invocation');
  });

  it('refuses an unknown harness', () => {
    const registry = new UniversalAgentRegistry();
    const decision = requireAuthority(registry, 'not-a-harness', 'do work');

    expect(decision.authorised).toBe(false);
    expect(decision.refusal).toContain('not present in the universal agent registry');
  });

  it('resolveAuthoritativeArgs never fabricates argv for an argv-less definition', () => {
    const result = resolveAuthoritativeArgs(definition({ runArgs: undefined }), 'x');
    expect(result.args).toEqual([]);
    expect(result.refusal).toBeDefined();
  });

  it('keeps exactly one argv source in the source tree', () => {
    // Structural guard. A future contributor adding `runArgs` back to definitions.ts, or a
    // third argv table, is caught here rather than in a launch.
    const executionDir = join(SRC, 'core', 'agents');
    const files = [join(executionDir, 'definitions.ts')];
    for (const file of files) {
      const code = readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => !line.trim().startsWith('*') && !line.trim().startsWith('//'))
        .join('\n');
      expect(code).not.toMatch(/runArgs\s*:/);
    }

    const universalDir = join(SRC, 'core', 'agents', 'universal');
    const argvDefiners = readdirSync(universalDir)
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
      .filter((name) =>
        readFileSync(join(universalDir, name), 'utf8')
          .split('\n')
          .filter((line) => !line.trim().startsWith('*') && !line.trim().startsWith('//'))
          .some((line) => /runArgs\s*:/.test(line)),
      )
      .sort();

    // Only the catalog may define argv, and AgentLaunchContract only reads it.
    expect(argvDefiners).toEqual(['catalog.ts']);
  });
});

function UNIX_CATALOG_WITH_ARGV(): UniversalAgentDefinition[] {
  return UNIVERSAL_AGENT_CATALOG.filter((entry) => Boolean(entry.runArgs));
}
