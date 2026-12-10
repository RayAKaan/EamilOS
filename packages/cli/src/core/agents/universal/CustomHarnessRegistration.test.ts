import { describe, it, expect } from 'vitest';
import { UniversalAgentRegistry } from './UniversalAgentRegistry.js';
import {
  registerCustomHarness,
  deriveBillingClass,
  CustomHarnessDefinitionSchema,
  type CustomHarnessDefinition,
} from './CustomHarnessRegistration.js';
import { requireAuthority } from './InvocationAuthority.js';

function candidate(overrides: Record<string, unknown> = {}) {
  return {
    id: 'custom:my-harness',
    name: 'My Harness',
    invocation: { executable: 'my-harness', flags: ['--quiet'], promptPlacement: 'append' },
    ...overrides,
  };
}

describe('CP-01 I-01 — safe custom harness registration', () => {
  it('registers a well-formed custom harness', () => {
    const registry = new UniversalAgentRegistry();
    const result = registerCustomHarness(registry, candidate());

    expect(result.registered).toBe(true);
    expect(result.refusals).toEqual([]);
    expect(registry.get('custom:my-harness')?.name).toBe('My Harness');
  });

  it('registers with unknown billing when nothing establishes otherwise', () => {
    const registry = new UniversalAgentRegistry();
    const result = registerCustomHarness(registry, candidate());

    // The default is unknown, which Free Only rejects. A custom harness is never implicitly free.
    expect(result.billingClass).toBe('unknown');
  });

  it('P04-AC-072 — a declaration cannot self-authorise billing', () => {
    const registry = new UniversalAgentRegistry();
    const result = registerCustomHarness(
      registry,
      candidate({ requestedBillingClass: 'free' }),
    );

    expect(result.registered).toBe(true);
    expect(result.billingClass).toBe('unknown');
    expect(result.warnings.join(' ')).toContain('cannot authorise its own billing');
  });

  it('P04-AC-072 — a self-asserting evidence source is rejected outright', () => {
    const registry = new UniversalAgentRegistry();
    const result = registerCustomHarness(
      registry,
      candidate({
        requestedBillingClass: 'free',
        billingEvidence: { assertedBy: 'definition', source: 'trust me', observedAt: '2026-12-10', class: 'free' },
      }),
    );

    expect(result.registered).toBe(false);
    expect(result.refusals.join(' ')).toContain('assertedBy');
  });

  it('accepts external evidence and lets evidence override the request', () => {
    const registry = new UniversalAgentRegistry();
    const result = registerCustomHarness(
      registry,
      candidate({
        requestedBillingClass: 'free',
        billingEvidence: {
          assertedBy: 'provider-documentation',
          source: 'https://example.test/pricing',
          observedAt: '2026-12-10',
          class: 'metered',
        },
      }),
    );

    expect(result.registered).toBe(true);
    expect(result.billingClass).toBe('metered');
    expect(result.warnings.join(' ')).toContain('Evidence takes precedence');
  });

  it('refuses an id that would shadow a catalog harness', () => {
    const registry = new UniversalAgentRegistry();
    const result = registerCustomHarness(registry, candidate({ id: 'custom:opencode' }));
    expect(result.registered).toBe(true); // namespaced, so it cannot shadow — recorded below

    const shadow = registerCustomHarness(
      registry,
      candidate({ id: 'opencode' }),
    );
    expect(shadow.registered).toBe(false);
    expect(shadow.refusals.join(' ')).toContain('custom:<slug>');

    // And the catalog entry is untouched.
    expect(registry.get('opencode')?.provider).toBe('opencode');
  });

  it('refuses to overwrite an existing registry entry', () => {
    const registry = new UniversalAgentRegistry();
    registerCustomHarness(registry, candidate());
    const again = registerCustomHarness(registry, candidate({ name: 'Replacement' }));

    expect(again.registered).toBe(false);
    expect(again.refusals.join(' ')).toContain('may not override');
    expect(registry.get('custom:my-harness')?.name).toBe('My Harness');
  });

  it('rejects shell metacharacters in executable and flags', () => {
    const registry = new UniversalAgentRegistry();
    for (const bad of ['sh -c', 'x; rm -rf /', 'a|b', '$(whoami)', 'a`b`', 'a\nb']) {
      const result = registerCustomHarness(
        registry,
        candidate({ id: 'custom:evil', invocation: { executable: bad, promptPlacement: 'append' } }),
      );
      expect(result.registered, `executable '${bad}' must be refused`).toBe(false);
    }

    const badFlag = registerCustomHarness(
      registry,
      candidate({ id: 'custom:evil2', invocation: { executable: 'ok', flags: ['--x; rm'], promptPlacement: 'append' } }),
    );
    expect(badFlag.registered).toBe(false);
  });

  it('routes a registered custom harness through the single invocation authority', () => {
    const registry = new UniversalAgentRegistry();
    registerCustomHarness(registry, candidate());

    const decision = requireAuthority(registry, 'custom:my-harness', 'build it');
    expect(decision.authorised).toBe(true);
    expect(decision.args).toEqual(['--quiet', 'build it']);
  });

  it('refuses a stdin-delivered custom harness at the argv authority rather than faking argv', () => {
    const registry = new UniversalAgentRegistry();
    registerCustomHarness(
      registry,
      candidate({ invocation: { executable: 'interactive-thing', promptPlacement: 'stdin' } }),
    );

    // It registers (interactive harnesses are legitimate), but it cannot be launched by argv.
    expect(registry.get('custom:my-harness')).toBeDefined();
    const decision = requireAuthority(registry, 'custom:my-harness', 'do work');
    expect(decision.authorised).toBe(false);
    expect(decision.refusal).toContain('no documented argv invocation');
  });
});

describe('CP-01 I-01 — billing derivation', () => {
  const parse = (value: unknown): CustomHarnessDefinition => CustomHarnessDefinitionSchema.parse(value);

  it('unknown without evidence', () => {
    expect(deriveBillingClass(parse(candidate())).billingClass).toBe('unknown');
  });

  it('is deterministic — same input, same class', () => {
    const input = candidate({
      requestedBillingClass: 'free',
      billingEvidence: { assertedBy: 'founder-decision', source: 'F-02', observedAt: '2026-12-10', class: 'free' },
    });
    const first = deriveBillingClass(parse(input));
    const second = deriveBillingClass(parse(input));
    expect(first.billingClass).toBe(second.billingClass);
    expect(first.billingClass).toBe('free');
  });
});
