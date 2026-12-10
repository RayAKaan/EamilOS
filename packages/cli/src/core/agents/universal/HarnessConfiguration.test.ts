import { describe, expect, it } from 'vitest';
import {
  resolveEffectiveConfig,
  matchCapabilities,
  requirementsForMode,
  HarnessConfigFileSchema,
  type ConfigLayer,
  type MandatoryPolicy,
} from './HarnessConfiguration.js';
import { unknownCapabilities, type AdapterCapabilities } from '../../execution/UniversalAdapterContract.js';

/**
 * EAM-P03 CP-06 — configuration precedence and capability matching.
 *
 * The property that matters: mandatory policy can narrow a user's configuration and can
 * never be widened by it (§K.3, §Q.4).
 */

const policy: MandatoryPolicy = {
  allowedWorkspaces: ['/home/user', '/tmp'],
  forbiddenPermissions: ['bypass-sandbox', 'no-approval'],
  maxTimeoutMs: 600_000,
  allowUnrestrictedPermissions: false,
};

const layer = (kind: ConfigLayer['kind'], config: ConfigLayer['config']): ConfigLayer => ({
  kind,
  harnessId: 'claude-code',
  config,
});

describe('EAM-P03 CP-06: configuration precedence', () => {
  it('user enablement and disablement are represented (U.61, U.62)', () => {
    const disabled = resolveEffectiveConfig('claude-code', [layer('user', { enabled: false })], policy);
    expect(disabled.effective.enabled).toBe(false);
    const enabled = resolveEffectiveConfig('claude-code', [layer('user', { enabled: true })], policy);
    expect(enabled.effective.enabled).toBe(true);
  });

  it('execution-specific configuration outranks project, which outranks user', () => {
    const result = resolveEffectiveConfig(
      'claude-code',
      [
        layer('user', { preferredModel: 'user-model' }),
        layer('project', { preferredModel: 'project-model' }),
        layer('execution', { preferredModel: 'execution-model' }),
      ],
      policy,
    );
    expect(result.effective.preferredModel).toBe('execution-model');
  });

  it('project configuration outranks user configuration when no execution override exists', () => {
    const result = resolveEffectiveConfig(
      'claude-code',
      [layer('user', { preferredModel: 'user-model' }), layer('project', { preferredModel: 'project-model' })],
      policy,
    );
    expect(result.effective.preferredModel).toBe('project-model');
  });

  it('a user cannot raise the timeout above mandatory policy', () => {
    const result = resolveEffectiveConfig(
      'claude-code',
      [layer('user', { timeoutMs: 9_999_999 })],
      policy,
    );
    expect(result.effective.timeoutMs).toBe(600_000);
    expect(result.narrowedByPolicy.join(' ')).toContain('timeoutMs');
  });

  it('a user may shorten the timeout — policy narrows, never widens', () => {
    const result = resolveEffectiveConfig('claude-code', [layer('user', { timeoutMs: 1000 })], policy);
    expect(result.effective.timeoutMs).toBe(1000);
  });

  it('workspace restrictions intersect and cannot be re-opened by a project layer', () => {
    const result = resolveEffectiveConfig(
      'claude-code',
      [
        layer('user', { workspaceRestrictions: ['/home/user/work', '/etc'] }),
        layer('project', { workspaceRestrictions: ['/home/user/work', '/etc'] }),
      ],
      policy,
    );
    // /etc is outside mandatory allowedWorkspaces and is removed.
    expect(result.effective.workspaceRestrictions).toEqual(['/home/user/work']);
  });

  it('forbidden permissions are removed by policy', () => {
    const result = resolveEffectiveConfig(
      'claude-code',
      [layer('user', { permissionPreferences: ['read', 'bypass-sandbox'] })],
      policy,
    );
    expect(result.effective.permissionPreferences).toEqual(['read']);
    expect(result.narrowedByPolicy.join(' ')).toContain('bypass-sandbox');
  });

  it('an empty permission list cannot mean "grant everything"', () => {
    const result = resolveEffectiveConfig(
      'claude-code',
      [layer('user', { permissionPreferences: [] })],
      policy,
    );
    expect(result.effective.permissionPreferences).toEqual(['default']);
    expect(result.effective.permissionPreferences).not.toHaveLength(0);
  });

  it('reports which layers actually applied', () => {
    const result = resolveEffectiveConfig(
      'claude-code',
      [layer('user', { enabled: true }), layer('project', { priority: 5 })],
      policy,
    );
    expect(result.appliedLayers).toContain('user');
    expect(result.appliedLayers).toContain('project');
  });

  it('stores environment references, not credential values', () => {
    const parsed = HarnessConfigFileSchema.parse({
      version: '1',
      harnesses: { 'claude-code': { environmentRefs: ['ANTHROPIC_API_KEY'] } },
    });
    expect(parsed.harnesses['claude-code'].environmentRefs).toEqual(['ANTHROPIC_API_KEY']);
  });
});

describe('EAM-P03 CP-06: capability matching', () => {
  const withCaps = (over: Partial<AdapterCapabilities>): AdapterCapabilities => {
    const caps = unknownCapabilities();
    for (const [key, value] of Object.entries(over)) {
      caps[key as keyof AdapterCapabilities] = value as AdapterCapabilities[keyof AdapterCapabilities];
    }
    return caps;
  };

  it('an interactive-only harness is rejected for an execution-mode requirement', () => {
    const caps = withCaps({
      nonInteractiveExecution: { support: 'unsupported', evidence: 'documentation' },
      workspaceModification: { support: 'supported', evidence: 'documentation' },
      cancellation: { support: 'supported', evidence: 'documentation' },
    });
    const match = matchCapabilities(caps, requirementsForMode('execution'));
    expect(match.satisfied).toBe(false);
    expect(match.unmet).toContainEqual({ key: 'nonInteractiveExecution', state: 'unsupported' });
  });

  it('unknown capability does NOT satisfy a mandatory requirement', () => {
    const caps = unknownCapabilities();
    const match = matchCapabilities(caps, requirementsForMode('execution'));
    expect(match.satisfied).toBe(false);
    expect(match.unmet.every((entry) => entry.state === 'unknown')).toBe(true);
  });

  it('a fully evidenced harness satisfies execution-mode requirements', () => {
    const caps = withCaps({
      nonInteractiveExecution: { support: 'supported', evidence: 'documentation' },
      workspaceModification: { support: 'supported', evidence: 'controlled_process' },
      cancellation: { support: 'supported', evidence: 'controlled_process' },
    });
    expect(matchCapabilities(caps, requirementsForMode('execution')).satisfied).toBe(true);
  });

  it('non-mandatory requirements never block selection', () => {
    const caps = unknownCapabilities();
    const match = matchCapabilities(caps, [{ key: 'streamingOutput', mandatory: false }]);
    expect(match.satisfied).toBe(true);
  });

  it('capability matching is not fooled by another harness supporting the capability', () => {
    // An adapter claiming nothing cannot inherit confidence from its neighbours (§K.5).
    const caps = unknownCapabilities();
    expect(matchCapabilities(caps, [{ key: 'structuredOutput', mandatory: true }]).satisfied).toBe(false);
  });
});
