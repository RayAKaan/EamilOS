import { probeProcess, firstLine } from './probeProcess.js';
import type { UniversalAgentDefinition, AgentDetectionResult } from './types.js';

async function probe(command: string, args: string[], timeoutMs: number): Promise<AgentDetectionResult> {
  // Shared bounded probe — see probeProcess.ts (EAM-P01-DEF-005).
  const result = await probeProcess(command, args, timeoutMs);
  if (result.timedOut) {
    return { id: command, installed: false, error: 'verification timeout' };
  }
  return {
    id: command,
    installed: result.ok,
    version: result.ok ? (firstLine(result.output) || undefined) : undefined,
    error: result.ok ? undefined : (result.error ?? 'verification failed'),
  };
}

export class InstallationVerifier {
  async verify(definition: UniversalAgentDefinition, executable?: string, timeoutMs = 5000): Promise<AgentDetectionResult> {
    const command = executable ?? definition.executableCandidates[0];
    if (!command) return { id: definition.id, installed: false, error: 'No executable candidate configured' };
    return probe(command, definition.versionArgs.length ? definition.versionArgs : ['--version'], timeoutMs);
  }
}
