import { probeProcess, firstLine } from './probeProcess.js';
import { UniversalAgentRegistry } from './UniversalAgentRegistry.js';
import type { AgentDoctorOptions, AgentHealthResult, UniversalAgentDefinition } from './types.js';

async function probe(executable: string, args: string[], timeoutMs: number): Promise<{ ok: boolean; detail: string }> {
  // Shared bounded probe — see probeProcess.ts (EAM-P01-DEF-005).
  const result = await probeProcess(executable, args, timeoutMs);
  if (result.timedOut) return { ok: false, detail: 'probe timed out' };
  return { ok: result.ok, detail: firstLine(result.output) || (result.error ?? `exit code ${result.code ?? 'unknown'}`) };
}

export class AgentDoctor {
  constructor(private readonly registry: UniversalAgentRegistry) {}

  async check(id: string, options: AgentDoctorOptions = {}): Promise<AgentHealthResult> {
    const health = await this.registry.health(id, options.timeoutMs ?? 3000);
    if (options.deep && health.installed && health.executable) {
      const definition = this.registry.get(id) as UniversalAgentDefinition;
      const version = await probe(health.executable, definition.versionArgs.length ? definition.versionArgs : ['--version'], options.timeoutMs ?? 3000);
      health.checks.push({ name: 'version-probe', ok: version.ok, detail: version.detail });
      const help = await probe(health.executable, ['--help'], options.timeoutMs ?? 3000);
      health.checks.push({ name: 'help-probe', ok: help.ok, detail: help.detail });
      health.ready = health.checks.every((check) => check.ok);
    }
    return health;
  }

  async checkAll(options: AgentDoctorOptions = {}): Promise<AgentHealthResult[]> {
    return Promise.all(this.registry.list().map((agent) => this.check(agent.id, options)));
  }
}
