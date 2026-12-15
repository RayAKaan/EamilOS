import { describe, expect, it } from 'vitest';
import * as core from '../core/index.js';
import { MissionControl as InterfaceControl } from '../core/mission-interface/MissionControl.js';
import { MissionControlPlane } from '../core/mission-control/MissionControl.js';

/**
 * EAM-P02-DEF-203 — two classes exported as `MissionControl`.
 *
 * `core/index.ts` star-exported `./mission-interface` and `./mission-control`, and
 * both declared a `MissionControl`. Export order silently decided which symbol a
 * library consumer received, while the CLI imported `mission-interface` directly.
 * So the library and the product were using different classes under one name — two
 * competing mission authorities reachable from the same import.
 *
 * The consolidation keeps both (they serve different layers: per-mission operator
 * control vs multi-mission coordination) but makes them unambiguously named.
 */
describe('EAM-P02-DEF-203: mission control authority is unambiguous', () => {
  it('the library export of MissionControl is the same class the CLI uses', () => {
    // The CLI imports from './mission-interface/MissionControl.js'. If the barrel
    // ever drifts back to exporting the other class under this name, this fails.
    expect(core.MissionControl).toBe(InterfaceControl);
  });

  it('the coordination plane is exported under its own distinct name', () => {
    expect(core.MissionControlPlane).toBe(MissionControlPlane);
  });

  it('the two authorities are not the same class and cannot be confused', () => {
    expect(core.MissionControl).not.toBe(core.MissionControlPlane);
    expect((core.MissionControl as unknown as { name: string }).name).toBe('MissionControl');
    expect((core.MissionControlPlane as unknown as { name: string }).name).toBe('MissionControlPlane');
  });

  it('the operator control plane exposes the interface the CLI calls', () => {
    const methods = Object.getOwnPropertyNames(InterfaceControl.prototype);
    for (const required of ['create', 'start', 'pause', 'resume', 'cancel', 'status', 'report']) {
      expect(methods).toContain(required);
    }
  });

  it('the coordination plane exposes the multi-mission interface its consumers use', () => {
    const methods = Object.getOwnPropertyNames(MissionControlPlane.prototype);
    for (const required of ['create', 'list', 'get', 'register', 'reconcile']) {
      expect(methods).toContain(required);
    }
  });
});
