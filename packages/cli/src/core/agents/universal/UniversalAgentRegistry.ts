import { spawn } from 'node:child_process';
import type { UniversalAgentDefinition, AgentDetectionResult, AgentHealthResult, UniversalCapabilities } from './types.js';
import { UNIVERSAL_AGENT_CATALOG } from './catalog.js';
import { UniversalAgentRuntime } from './AgentRuntime.js';
import { AuthenticationManager } from './AuthenticationManager.js';
import type { UniversalAgentEventBus } from './AgentEventBus.js';
import type { ExecutionStore } from './ExecutionStore.js';

/**
 * Probe whether an executable exists and capture its version line.
 *
 * EAM-P01-DEF-005 (P1): the previous implementation called `child.kill()` on
 * timeout but spawns through a shell, so only the shell received SIGTERM. Any
 * grandchild (very common: an `npx`/`sh` wrapper, or a harness that blocks)
 * survived, inherited the stdio pipes, and kept the Node event loop alive.
 * Result: `agents list` / `agents doctor` hung indefinitely — 90s and 300s
 * observed with a harness whose `--version` blocks.
 *
 * A discovery probe must always return within its bound and must never leave
 * a live process behind (directive CP-06 J.5, J.6).
 *
 * Fixes: spawn detached on POSIX so the child leads its own process group,
 * terminate the whole group (SIGTERM then SIGKILL), destroy the stdio pipes,
 * and unref the handle so a survivor can never hold the CLI open.
 */
function commandExists(command: string, args: string[], timeoutMs = 3000): Promise<{ ok: boolean; version?: string; error?: string }> {
  return new Promise((resolve) => {
    const isWindows = process.platform === 'win32';
    const child = isWindows
      ? spawn('cmd.exe', ['/d', '/c', command, ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
      : spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true });

    let out = '';
    let err = '';
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const releasePipes = () => {
      try { child.stdout?.destroy(); } catch { /* already closed */ }
      try { child.stderr?.destroy(); } catch { /* already closed */ }
    };

    const terminateGroup = () => {
      if (!child.pid) return;
      if (isWindows) {
        // taskkill terminates the child and its tree; best effort only.
        try { spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true }); } catch { /* ignore */ }
        return;
      }
      try { process.kill(-child.pid, 'SIGTERM'); } catch { /* group already gone */ }
      killTimer = setTimeout(() => {
        try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* already gone */ }
      }, 250);
      killTimer.unref?.();
    };

    const finish = (result: { ok: boolean; version?: string; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      releasePipes();
      try { child.unref(); } catch { /* ignore */ }
      resolve(result);
    };

    const timer = setTimeout(() => {
      terminateGroup();
      finish({ ok: false, error: `timeout after ${timeoutMs}ms` });
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on('data', (d: Buffer) => { out += d.toString(); });
    child.stderr?.on('data', (d: Buffer) => { err += d.toString(); });
    child.once('error', (e) => finish({ ok: false, error: e.message }));
    child.once('close', (code) => finish(code === 0
      ? { ok: true, version: (out || err).trim().split(/\r?\n/)[0] || 'installed' }
      : { ok: false, error: err.trim() || 'exit code ' + (code ?? 'unknown') }));
  });
}

export class UniversalAgentRegistry {
  private definitions = new Map<string, UniversalAgentDefinition>();
  private detections = new Map<string, AgentDetectionResult>();
  private readonly auth = new AuthenticationManager();

  constructor(definitions: UniversalAgentDefinition[] = UNIVERSAL_AGENT_CATALOG) {
    for (const definition of definitions) this.definitions.set(definition.id, definition);
  }

  list(): UniversalAgentDefinition[] { return [...this.definitions.values()]; }
  get(id: string): UniversalAgentDefinition | undefined { return this.definitions.get(id); }

  async detectOne(id: string, timeoutMs = 3000): Promise<AgentDetectionResult> {
    const definition = this.get(id);
    if (!definition) return { id, installed: false, error: 'Unknown agent' };
    let lastError = 'not found';
    for (const executable of definition.executableCandidates) {
      const result = await commandExists(executable, definition.versionArgs.length ? definition.versionArgs : ['--version'], timeoutMs);
      if (result.ok) {
        const detection = { id, installed: true, executable, version: result.version };
        this.detections.set(id, detection);
        return detection;
      }
      lastError = result.error ?? lastError;
    }
    const detection = { id, installed: false, error: lastError };
    this.detections.set(id, detection);
    return detection;
  }

  async detectAll(options: { timeoutMs?: number } = {}): Promise<AgentDetectionResult[]> {
    return Promise.all(this.list().map((agent) => this.detectOne(agent.id, options.timeoutMs ?? 3000)));
  }

  async health(id: string, timeoutMs = 3000): Promise<AgentHealthResult> {
    const definition = this.get(id);
    if (!definition) return { id, installed: false, authenticated: false, ready: false, checks: [{ name: 'definition', ok: false, detail: 'Unknown agent' }] };
    const detection = await this.detectOne(id, timeoutMs);
    const checks: AgentHealthResult['checks'] = [
      { name: 'platform', ok: definition.platforms.includes(process.platform), detail: process.platform },
      { name: 'installed', ok: detection.installed, detail: detection.version ?? detection.error },
    ];
    if (!detection.installed) return { ...detection, authenticated: false, ready: false, checks };
    checks.push({ name: 'protocol', ok: definition.protocols.length > 0, detail: definition.protocols.join(', ') });
    const auth = this.auth.inspect(definition);
    checks.push({ name: 'authentication', ok: auth.status !== 'missing', detail: auth.detail });
    const authenticated: boolean | 'unknown' = auth.status === 'authenticated' ? true : auth.status === 'missing' ? false : 'unknown';
    return { ...detection, authenticated, ready: detection.installed && checks.every((check) => check.ok), checks };
  }

  async healthAll(timeoutMs = 3000): Promise<AgentHealthResult[]> {
    return Promise.all(this.list().map((agent) => this.health(agent.id, timeoutMs)));
  }

  getDetection(id: string): AgentDetectionResult | undefined { return this.detections.get(id); }
  getInstalled(): UniversalAgentDefinition[] { return this.list().filter((agent) => this.detections.get(agent.id)?.installed); }

  getByCapabilities(requirements: Partial<Record<keyof UniversalCapabilities, boolean>>): UniversalAgentDefinition[] {
    return this.list().filter((agent) => Object.entries(requirements).every(([key, required]) => !required || agent.capabilities[key as keyof UniversalCapabilities]));
  }

  createRuntime(id: string, options: { workingDir: string; timeoutMs?: number; events?: UniversalAgentEventBus; store?: ExecutionStore }): UniversalAgentRuntime {
    const definition = this.get(id);
    if (!definition) throw new Error('Unknown agent: ' + id);
    return new UniversalAgentRuntime(definition, { ...options, executable: this.detections.get(id)?.executable });
  }
}
