/**
 * EAM-P06 CP-06 — a minimal JSON-RPC 2.0 client for the `hc` (herdr-core) socket.
 *
 * Written against behaviour verified in CP-03, not against the published schema:
 *
 *   - one JSON message per line on a unix socket (confirmed by writing a raw frame by hand)
 *   - `hello` is the capability source; the schema is a superset and overstates
 *     (schema 44 methods, this core 36 — CP-03 P06-D-04)
 *   - errors carry a stable `data.kind`, and `hc` writes them to **stderr** on the CLI
 *     path (found the hard way in CP-01: parsing stdout only reported two passing
 *     upstream behaviours as failures)
 *
 * Deliberately transport-only. It knows how to send a request and read one reply. It does not
 * know what a terminal is; the backend does.
 */

import { connect, type Socket } from 'node:net';

export interface RpcErrorShape {
  readonly kind: string;
  readonly message: string;
  readonly hint?: string;
}

export class HcRpcError extends Error {
  readonly kind: string;
  readonly hint?: string;

  constructor(error: HcRawError) {
    super(error.hint ? `${error.message} (${error.hint})` : String(error.message ?? 'hc error'));
    this.name = 'HcRpcError';
    // The contract says errors carry a stable `data.kind`. Executing against hc 0.1.23 showed the
    // kind nested under `data`, not at the top level: reading `error.kind` yielded undefined while
    // the message read fine. Both shapes are accepted so a future core that hoists it still maps.
    this.kind = error.data?.kind ?? error.kind ?? 'unknown';
    this.hint = error.hint ?? error.data?.hint;
  }
}

/** The raw JSON-RPC error object as hc actually sends it. */
export interface HcRawError {
  readonly kind?: string;
  readonly message?: string;
  readonly hint?: string;
  readonly data?: { readonly kind?: string; readonly hint?: string };
}

export interface HcRpcClientOptions {
  readonly socketPath: string;
  /** Per-call timeout. A JSON-RPC reply that never arrives is not a success. */
  readonly timeoutMs?: number;
}

/**
 * One request per connection.
 *
 * `hc` treats each socket connection as a client session, and the protocol is simple enough that
 * reconnect-per-call avoids a whole class of half-open-connection bugs. The cost is a unix socket
 * connect per operation, which is microseconds on a local socket and buys unambiguous failure.
 */
export class HcRpcClient {
  private nextId = 1;

  constructor(private readonly options: HcRpcClientOptions) {}

  async call<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    const payload = `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`;
    const timeoutMs = this.options.timeoutMs ?? 20_000;

    const line = await this.roundTrip(payload, timeoutMs);

    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new Error(`hc returned a non-JSON reply to ${method}: ${line.slice(0, 200)}`);
    }

    const envelope = parsed as {
      id?: unknown;
      result?: T;
      error?: HcRawError;
    };

    if (envelope.error) throw new HcRpcError(envelope.error);
    if (!('result' in envelope)) {
      throw new Error(`hc reply to ${method} carried neither a result nor an error.`);
    }
    return envelope.result as T;
  }

  private roundTrip(payload: string, timeoutMs: number): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const socket: Socket = connect(this.options.socketPath);
      let buffer = '';
      let settled = false;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.destroy();
        fn();
      };

      const timer = setTimeout(() => {
        finish(() =>
          reject(
            new Error(
              `hc did not answer within ${timeoutMs}ms. A reply that never arrives is not a success; ` +
                'treating it as one would assert an outcome nobody observed.',
            ),
          ),
        );
      }, timeoutMs);
      // Do not hold the event loop open for a socket we are about to destroy.
      if (typeof timer.unref === 'function') timer.unref();

      socket.on('error', (error) => finish(() => reject(error)));
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        const newline = buffer.indexOf('\n');
        if (newline >= 0) finish(() => resolve(buffer.slice(0, newline)));
      });
      socket.on('close', () => {
        // A close without a complete line is a truncated reply, not an empty result.
        finish(() => reject(new Error('hc closed the connection without replying.')));
      });

      socket.write(payload);
    });
  }

  /** `hello` — the negotiated capability envelope. */
  async hello(): Promise<{
    core?: { id?: string; name?: string };
    features?: string[];
    framed?: boolean;
    generation?: number;
    methods?: string[];
    version?: string;
  }> {
    return this.call('hello');
  }
}
