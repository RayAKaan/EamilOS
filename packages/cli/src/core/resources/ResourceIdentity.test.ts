import { describe, expect, it } from 'vitest';
import {
  asAccountId,
  asHarnessId,
  asModelId,
  asProviderId,
  ResourceRegistry,
  resourceKeyString,
  validateRegistry,
  containsCredentialMaterial,
  isAuthoritative,
  type ResourceRegistryData,
} from './ResourceIdentity.js';

/**
 * EAM-P04 CP-03 — resource identity.
 *
 * The tests here are mostly about things that must **refuse to load**, because a registry is the
 * input to every routing decision and a bad registry produces confident wrong answers rather than
 * errors.
 */

const evidence = { strength: 'founder_declared' as const, source: 'founder decision 2026-12-10' };

const baseRegistry = (): ResourceRegistryData => ({
  providers: [
    { id: 'anthropic', displayName: 'Anthropic', billingClass: 'subscription_included', billingEvidence: evidence, documentationUrls: [], quotaObservability: 'error_only', exhaustionSignals: [] },
    { id: 'local', displayName: 'Local runtime', billingClass: 'local', billingEvidence: evidence, documentationUrls: [], quotaObservability: 'none_documented', exhaustionSignals: [] },
  ],
  accounts: [
    { id: 'acct-sub', providerId: 'anthropic', label: 'pro subscription', authorised: true, billingClass: 'subscription_included', quotas: [], spendingLimitUsd: null },
    { id: 'acct-local', providerId: 'local', label: 'this machine', authorised: true, billingClass: 'local', quotas: [], spendingLimitUsd: null },
  ],
  models: [
    { id: 'sonnet', providerId: 'anthropic', displayName: 'Sonnet', quotas: [], subscriptionIncluded: true },
    { id: 'llama-local', providerId: 'local', displayName: 'Local model', quotas: [], subscriptionIncluded: null },
  ],
  bindings: [
    { harnessId: 'claude-code', providerId: 'anthropic', accountId: 'acct-sub', modelId: 'sonnet', evidence, authorised: true, automaticSwitchPermitted: false },
    { harnessId: 'ollama', providerId: 'local', accountId: 'acct-local', modelId: 'llama-local', evidence, authorised: true, automaticSwitchPermitted: true },
  ],
  pools: [],
  evidence,
});

describe('resource identity', () => {
  it('treats the five identity levels as distinct even when the strings collide', () => {
    // A harness and a provider can genuinely share a name. The branded types are what stop a
    // function that wants a ProviderId from being handed a HarnessId.
    const key = {
      harnessId: asHarnessId('anthropic'),
      providerId: asProviderId('anthropic'),
      accountId: asAccountId('acct'),
      modelId: asModelId('sonnet'),
    };
    expect(resourceKeyString(key)).toBe('anthropic|anthropic|acct|sonnet');
    expect(resourceKeyString(key)).not.toBe(resourceKeyString({ ...key, providerId: asProviderId('other') }));
  });

  it('cannot be forged by a component containing the separator', () => {
    // Without escaping, { a|b, c } and { a, b|c } would produce the same key string — and two
    // different resources would share a ledger.
    const a = resourceKeyString({ harnessId: asHarnessId('a|b'), providerId: asProviderId('c'), accountId: asAccountId('d'), modelId: asModelId('e') });
    const b = resourceKeyString({ harnessId: asHarnessId('a'), providerId: asProviderId('b|c'), accountId: asAccountId('d'), modelId: asModelId('e') });
    expect(a).not.toBe(b);
  });

  it('distinguishes one harness pointed at two providers', () => {
    // The Gemini-CLI-can-be-Vertex-or-public case. Same program, different billing.
    const data = baseRegistry();
    data.providers.push({ id: 'vertex', displayName: 'Vertex', billingClass: 'metered', billingEvidence: evidence, documentationUrls: [], quotaObservability: 'none_documented', exhaustionSignals: [] });
    data.accounts.push({ id: 'acct-vertex', providerId: 'vertex', label: 'metered vertex', authorised: true, billingClass: 'metered', quotas: [], spendingLimitUsd: null });
    data.models.push({ id: 'gemini', providerId: 'vertex', displayName: 'Gemini', quotas: [], subscriptionIncluded: false });
    data.bindings.push({ harnessId: 'claude-code', providerId: 'vertex', accountId: 'acct-vertex', modelId: 'gemini', evidence, authorised: true, automaticSwitchPermitted: false });

    const registry = new ResourceRegistry(data);
    const bindings = registry.bindingsForHarness('claude-code');
    expect(bindings).toHaveLength(2);
    expect(registry.billingClassOf({ harnessId: asHarnessId('claude-code'), providerId: asProviderId('anthropic'), accountId: asAccountId('acct-sub'), modelId: asModelId('sonnet') })).toBe('subscription_included');
    expect(registry.billingClassOf({ harnessId: asHarnessId('claude-code'), providerId: asProviderId('vertex'), accountId: asAccountId('acct-vertex'), modelId: asModelId('gemini') })).toBe('metered');
  });

  it('propagates unknown rather than inheriting a free provider class', () => {
    // An account that does not know its own billing is not made free by its provider being free.
    const data = baseRegistry();
    data.accounts[0] = { ...data.accounts[0], billingClass: 'unknown' };
    const registry = new ResourceRegistry(data);
    const cls = registry.billingClassOf({ harnessId: asHarnessId('claude-code'), providerId: asProviderId('anthropic'), accountId: asAccountId('acct-sub'), modelId: asModelId('sonnet') });
    expect(cls).toBe('unknown');
  });
});

describe('registry validation refuses to load unsafe input', () => {
  it('rejects overlapping pools, which would double count one request (V.10)', () => {
    const data = baseRegistry();
    const shared = resourceKeyString({ harnessId: asHarnessId('claude-code'), providerId: asProviderId('anthropic'), accountId: asAccountId('acct-sub'), modelId: asModelId('sonnet') });
    data.pools.push(
      { id: 'pool-a', displayName: 'A', memberKeys: [shared], quota: { unit: 'requests', window: 'per_day', limit: 100, onExhaustion: 'blocks', evidence }, observationSource: 'aggregate_of_members' },
      { id: 'pool-b', displayName: 'B', memberKeys: [shared], quota: { unit: 'requests', window: 'per_day', limit: 100, onExhaustion: 'blocks', evidence }, observationSource: 'aggregate_of_members' },
    );
    const problems = validateRegistry(data);
    expect(problems.map((p) => p.code)).toContain('OVERLAPPING_POOLS');
    expect(() => new ResourceRegistry(data)).toThrow(/OVERLAPPING_POOLS/);
  });

  it('rejects a credential pasted into an account label (V.29)', () => {
    const data = baseRegistry();
    data.accounts[0] = { ...data.accounts[0], label: 'my key sk-ant-api03-QWERTYUIOPASDFGHJKLZX' };
    const problems = validateRegistry(data);
    expect(problems.map((p) => p.code)).toContain('CREDENTIAL_MATERIAL_IN_LABEL');
    expect(() => new ResourceRegistry(data)).toThrow(/CREDENTIAL/);
  });

  it('recognises credential shapes but does not flag ordinary labels', () => {
    expect(containsCredentialMaterial('sk-proj-abcdefghijklmnopqrstuvwx')).toBe(true);
    expect(containsCredentialMaterial('AIzaSyA1234567890abcdefghijklmnopqrs')).toBe(true);
    expect(containsCredentialMaterial('-----BEGIN RSA PRIVATE KEY-----')).toBe(true);
    expect(containsCredentialMaterial('work subscription')).toBe(false);
    expect(containsCredentialMaterial('acct-sk-short')).toBe(false);
  });

  it('rejects dangling references and duplicate bindings', () => {
    const data = baseRegistry();
    data.bindings.push({ ...data.bindings[0] });
    data.bindings.push({ harnessId: 'x', providerId: 'nope', accountId: 'nope', modelId: 'nope', evidence, authorised: false, automaticSwitchPermitted: false });
    const codes = validateRegistry(data).map((p) => p.code);
    expect(codes).toContain('DUPLICATE_BINDING');
    expect(codes).toContain('DANGLING_REFERENCE');
  });

  it('rejects a one-member pool, which shares nothing', () => {
    const data = baseRegistry();
    const key = resourceKeyString({ harnessId: asHarnessId('ollama'), providerId: asProviderId('local'), accountId: asAccountId('acct-local'), modelId: asModelId('llama-local') });
    data.pools.push({ id: 'lonely', displayName: 'Lonely', memberKeys: [key], quota: { unit: 'requests', window: 'per_day', limit: 10, onExhaustion: 'blocks', evidence }, observationSource: 'founder_declared' });
    expect(validateRegistry(data).map((p) => p.code)).toContain('POOL_TOO_SMALL');
  });
});

describe('evidence strength', () => {
  it('does not accept an assertion as evidence', () => {
    expect(isAuthoritative({ strength: 'asserted' })).toBe(false);
    expect(isAuthoritative(undefined)).toBe(false);
    expect(isAuthoritative({ strength: 'founder_declared', source: 'decision' })).toBe(true);
    expect(isAuthoritative({ strength: 'provider_documented', source: 'https://example.com/docs' })).toBe(true);
  });
});
