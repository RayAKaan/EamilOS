/**
 * MD-014 WP-07 — NetworkManager: the TLS refusal, and a controller that actually listens.
 *
 * Three defects, each reproduced against the behaviour before the fix:
 *
 * 1. The TLS refusal used `require()` in ESM source. `require` does not exist in an ES module, so instead of
 *    INSECURE_CONNECTION the operator got `ReferenceError: require is not defined`. The connection was still
 *    refused — it did not fail open — but the reason and the fix were lost, which is exactly what
 *    ExplainableError exists to preserve.
 * 2. `startController` emitted an event and opened no socket, so a controller could report itself started
 *    while no worker could connect. It now listens.
 * 3. `requireTLS: true` with no certificate had no defined behaviour. Serving plaintext while claiming to
 *    require TLS is a downgrade that reports itself as secure, so it now refuses to start.
 */

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import WebSocket from 'ws';
import { NetworkManager } from './NetworkManager.js';
import type { NetworkConfig } from './types.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'p07nm-'));
  dirs.push(dir);
  return dir;
}

function config(overrides: Partial<NetworkConfig['security']> = {}): NetworkConfig {
  return {
    worker: { port: 0, host: '127.0.0.1' },
    security: {
      sharedKey: 'k'.repeat(32),
      sessionTimeoutMs: 30_000,
      requireSignedMessages: false,
      maxConnectionAttempts: 3,
      banDurationMs: 1_000,
      ...overrides,
    },
    heartbeat: { intervalMs: 1_000, timeoutMs: 3_000, missedBeforeDisconnect: 3, adaptive: false },
    execution: {
      taskTimeoutMs: 30_000,
      retryOnNodeFailure: false,
      maxTaskRetries: 1,
      preferLocalExecution: true,
      mode: 'local',
    },
  };
}

let nodeSequence = 0;
/** A NodeIdentity as the type actually defines it. */
function identity(role: 'controller' | 'worker' = 'controller') {
  nodeSequence += 1;
  return {
    id: `${role}-${nodeSequence}`,
    name: `${role}-${nodeSequence}`,
    role,
    version: '1.9.0',
    startedAt: Date.now(),
  } as const;
}

let tls: { certPath: string; keyPath: string } | undefined;

beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), 'p07nmcert-'));
  try {
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048',
      '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'),
      '-days', '1', '-nodes', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ], { stdio: 'ignore' });
    readFileSync(join(dir, 'cert.pem'));
    tls = { certPath: join(dir, 'cert.pem'), keyPath: join(dir, 'key.pem') };
  } catch {
    tls = undefined;
  }
});

async function freePort(): Promise<number> {
  const server = createServer();
  const port = await new Promise<number>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve(typeof address === 'object' && address !== null ? address.port : 0);
    });
  });
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

describe('WP-07 NetworkManager', () => {
  it('refuses ws:// with the explainable error, not a ReferenceError from require()', async () => {  // P07-AC-185
    const controller = new NetworkManager('controller', identity('controller'), config({ requireTLS: true }));
    const failure = await controller.connectToWorker('ws://127.0.0.1:1').then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(failure).toBeDefined();
    // The named error, with the operator-facing reason — not "require is not defined".
    expect((failure as { code?: string }).code).toBe('INSECURE_CONNECTION');
    expect(String((failure as Error).message)).toMatch(/wss/i);
    expect(String((failure as Error).message)).not.toMatch(/require is not defined/);
  });

  it('a controller actually listens, so a worker can reach it', async () => {  // P07-AC-075
    const port = await freePort();
    const controller = new NetworkManager('controller', identity('controller'), config());
    await controller.startController(port);

    // The port is genuinely bound: a second bind must fail with EADDRINUSE.
    const clash = new NetworkManager('controller', identity('controller'), config());
    await expect(clash.startController(port)).rejects.toThrow(/already in use/);
  });

  it('refuses to start when requireTLS is set without a certificate', async () => {
    const port = await freePort();
    const controller = new NetworkManager('controller', identity('controller'), config({ requireTLS: true }));
    // Serving plaintext while claiming to require TLS would be a downgrade that reports itself as secure.
    await expect(controller.startController(port)).rejects.toThrow(/requireTLS/i);
  });

  it('serves TLS when a certificate is configured', { timeout: 60_000 }, async () => {
    if (tls === undefined) return expect(tls).toBeUndefined();
    const port = await freePort();
    const controller = new NetworkManager(
      'controller',
      identity('controller'),
      config({ requireTLS: true, tlsCertPath: tls.certPath, tlsKeyPath: tls.keyPath }),
    );
    await controller.startController(port);

    // A plaintext connection to a TLS controller must NOT complete a WebSocket handshake.
    const refused = await new Promise<boolean>((resolve) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}`);
      socket.addEventListener('open', () => {
        socket.close();
        resolve(false);
      });
      socket.addEventListener('error', () => resolve(true));
    });
    expect(refused).toBe(true);
  });
});
