import { createRequire } from 'node:module';
import type {
  PtyBackend,
  PtyBackendSession,
  PtyDimensions,
  PtySessionRequest,
} from './PtyTypes.js';

export interface NodePtyProcessLike {
  readonly pid: number;
  readonly cols: number;
  readonly rows: number;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
  onData(listener: (data: string) => void): { dispose(): void };
  onExit(listener: (event: { exitCode: number; signal?: number }) => void): { dispose(): void };
}

export interface NodePtyModuleLike {
  spawn(
    file: string,
    args: string[],
    options: {
      name: string;
      cols: number;
      rows: number;
      cwd: string;
      env: Record<string, string>;
    },
  ): NodePtyProcessLike;
}

function signalName(signal: number | undefined): string | null {
  if (signal === undefined || signal === 0) return null;
  return String(signal);
}

class NodePtyBackendSession implements PtyBackendSession {
  readonly pid: number;

  constructor(
    private readonly process: NodePtyProcessLike,
    private readonly sessionId: string,
  ) {
    this.pid = process.pid;
  }

  write(data: string): void {
    this.process.write(data);
  }

  resize(dimensions: PtyDimensions): void {
    this.process.resize(dimensions.cols, dimensions.rows);
  }

  terminate(signal?: string): void {
    this.process.kill(signal);
  }

  onData(listener: (stream: 'stdout' | 'stderr', data: string) => void): () => void {
    const subscription = this.process.onData((data) => listener('stdout', data));
    return () => subscription.dispose();
  }

  onExit(listener: (exitCode: number | null, signal: string | null) => void): () => void {
    const subscription = this.process.onExit((event) => {
      listener(event.exitCode, signalName(event.signal));
    });
    return () => subscription.dispose();
  }

  dispose(): void {
    // node-pty subscriptions are explicitly disposed by the manager.
    // The process itself remains under manager lifecycle control.
    void this.sessionId;
  }
}

/**
 * Native PTY backend backed by node-pty.
 *
 * node-pty provides pseudoterminals on Linux, macOS and Windows. EamilOS
 * deliberately keeps this platform detail behind PtyBackend so the manager
 * remains platform-neutral.
 *
 * Attach is process-local in 5B. Durable/restart-safe terminal attachment
 * belongs to Phase 5C.
 */
export class NodePtyBackend implements PtyBackend {
  private readonly sessions = new Map<string, NodePtyProcessLike>();

  /**
   * MD-014 WP-09 — the native module is required LAZILY.
   *
   * `import * as nodePty from 'node-pty'` runs at module load, and node-pty loads its native addon there. The
   * published package ships no `prebuilds/linux-x64`, so in an installed environment the import throws and
   * takes the whole CLI down — `eamilos --version` included — before any command can decide whether it needs
   * a PTY. The backend is optional for most commands, so the failure is deferred to the point of use and
   * reported as `backend_unavailable`, which is the same honest degradation the terminal layer already uses
   * when no backend is present.
   */
  constructor(private readonly pty?: NodePtyModuleLike) {}

  async create(request: PtySessionRequest): Promise<PtyBackendSession> {
    if (this.sessions.has(request.sessionId)) {
      throw new Error(`PTY backend session already exists: ${request.sessionId}`);
    }

    const dimensions = request.dimensions ?? { cols: 120, rows: 40 };
    const env = {
      ...process.env,
      ...(request.env ?? {}),
    } as Record<string, string>;

    const pty = this.pty;
    if (pty === undefined) {
      throw new Error('node-pty is unavailable on this install; no PTY can be created');
    }
    const ptyProcess = pty.spawn(request.command, request.args, {
      name: 'xterm-256color',
      cols: dimensions.cols,
      rows: dimensions.rows,
      cwd: request.cwd,
      env,
    });

    this.sessions.set(request.sessionId, ptyProcess);
    return new NodePtyBackendSession(ptyProcess, request.sessionId);
  }

  async attach(sessionId: string): Promise<PtyBackendSession> {
    const process = this.sessions.get(sessionId);
    if (!process) {
      throw new Error(
        `PTY backend session not found in current process: ${sessionId}`,
      );
    }

    return new NodePtyBackendSession(process, sessionId);
  }
}

/**
 * Load node-pty, or explain why it could not be loaded.
 *
 * Returns the reason rather than throwing: a caller that needs a PTY must decide what to do about the absence,
 * and every other caller should be able to run without one.
 */
export function loadNodePtyModule(): { module: NodePtyModuleLike } | { unavailable: string } {
  try {
    /**
     * `createRequire`, not a bare `require`: this file is an ES module, where `require` is not defined. The
     * earlier NetworkManager defect in this phase was exactly that mistake — the failure path threw
     * `ReferenceError: require is not defined` and reported nothing useful.
     */
    const loaded = createRequire(import.meta.url)('node-pty') as NodePtyModuleLike;
    return { module: loaded };
  } catch (error) {
    return { unavailable: error instanceof Error ? error.message : String(error) };
  }
}

export function createNodePtyBackend(): NodePtyBackend {
  const loaded = loadNodePtyModule();
  if ('unavailable' in loaded) {
    throw new Error(`node-pty is unavailable on this install: ${loaded.unavailable}`);
  }
  return new NodePtyBackend(loaded.module);
}
