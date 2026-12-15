import { describe, expect, it } from 'vitest';
import { capabilitiesFor, DOCUMENTED_CAPABILITIES } from './HarnessCapabilities.js';
import { UNIVERSAL_AGENT_CATALOG } from './catalog.js';
import { CAPABILITY_KEYS } from '../../execution/UniversalAdapterContract.js';
import { matchCapabilities, requirementsForMode } from './HarnessConfiguration.js';

/**
 * EAM-P03 CP-07 — capability declarations.
 *
 * §K.5: a capability may not be inferred because another harness supports it, so every
 * claim must carry documentation evidence. §T.7: unsupported must never read as supported.
 */
describe('EAM-P03 CP-07: harness capability declarations', () => {
  it('every claim on a documented harness cites a documentation source', () => {
    for (const [id, caps] of Object.entries(DOCUMENTED_CAPABILITIES)) {
      for (const key of CAPABILITY_KEYS) {
        const claim = caps[key];
        expect(claim, `${id}.${key} missing`).toBeTruthy();
        if (claim.support === 'supported') {
          expect(claim.evidence, `${id}.${key} claims support without evidence`).toBe('documentation');
          expect(claim.verifiedAgainst, `${id}.${key} has no source URL`).toBeTruthy();
        }
      }
    }
  });

  it('all six documented harnesses satisfy execution-mode requirements', () => {
    for (const id of Object.keys(DOCUMENTED_CAPABILITIES)) {
      const match = matchCapabilities(capabilitiesFor(id), requirementsForMode('execution'));
      expect(match.satisfied, `${id} cannot run execution mode: ${JSON.stringify(match.unmet)}`).toBe(true);
    }
  });

  it('an undocumented harness can NEVER be selected automatically', () => {
    // 29 of 35 entries have no verified invocation. They must fail capability matching,
    // which is what stops `eamilos` from launching a TUI and waiting forever.
    for (const entry of UNIVERSAL_AGENT_CATALOG) {
      if (DOCUMENTED_CAPABILITIES[entry.id]) continue;
      const match = matchCapabilities(capabilitiesFor(entry.id), requirementsForMode('execution'));
      expect(match.satisfied, `${entry.id} should not be selectable`).toBe(false);
    }
  });

  it('nothing is claimed supported without documentation — no capability is inherited', () => {
    const caps = capabilitiesFor('unknown-harness-id');
    for (const key of CAPABILITY_KEYS) {
      expect(caps[key].support).toBe('unknown');
    }
  });

  it('claude-code does not claim provider selection (it is Anthropic-only)', () => {
    const caps = capabilitiesFor('claude-code');
    expect(caps.providerSelection.support).toBe('unsupported');
  });

  it('a capability not documented stays unknown, not unsupported', () => {
    // "We did not establish this" is different from "the harness cannot do it".
    const caps = capabilitiesFor('claude-code');
    expect(caps.authenticationInspection.support).toBe('unknown');
  });

  it('codex is not claimed to modify the workspace without the sandbox flag', () => {
    const caps = capabilitiesFor('codex-cli');
    expect(caps.workspaceModification.support).toBe('supported');
    expect(caps.workspaceModification.note).toContain('workspace-write');
  });

  it('structured output is no longer understated on the four production harnesses', () => {
    for (const id of ['claude-code', 'codex-cli', 'gemini-cli', 'opencode']) {
      expect(capabilitiesFor(id).structuredOutput.support).toBe('supported');
    }
  });

  it('native session resume is claimed only where documented', () => {
    expect(capabilitiesFor('claude-code').nativeSessionResume.support).toBe('supported');
    expect(capabilitiesFor('codex-cli').nativeSessionResume.support).toBe('supported');
    expect(capabilitiesFor('gemini-cli').nativeSessionResume.support).toBe('supported');
    expect(capabilitiesFor('opencode').nativeSessionResume.support).toBe('supported');
    expect(capabilitiesFor('goose').nativeSessionResume.support).toBe('supported');
    // aider does not document a resume mechanism — stays unknown.
    expect(capabilitiesFor('aider').nativeSessionResume.support).toBe('unknown');
  });
});
