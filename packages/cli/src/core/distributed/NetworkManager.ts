import { readFileSync } from 'node:fs';
import { EventEmitter } from 'events';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import type http from 'http';
import type {
  NodeRole,
  NodeIdentity,
  NodeStatus,
  NetworkConfig,
  NetworkMessage,
  NetworkMessageType,
  WorkerConnection,
  NetworkCapacity,
  AuthChallengePayload,
  AuthResponsePayload,
  AuthResultPayload,
  TaskStreamPayload,
  TaskRejectedPayload,
  TaskPausePayload,
  TaskResumePayload,
  NodeMetrics,
} from './types.js';
import {
  generateUUID,
  generateChallenge,
  createHMAC,
  verifyMessage,
  validateMessage,
  serializeMessageToString,
  parseMessage,
} from './protocol.js';
import { NodeCapabilityScanner } from './NodeCapabilityScanner.js';
import { ExplainableError } from '../errors/ExplainableError.js';
import { createServer as createHttpsServer } from 'node:https';

type EventHandler = (...args: unknown[]) => void;

const ROLLING_WINDOW_SIZE = 20;

export class NetworkManager extends EventEmitter {
  private role: NodeRole;
  private identity: NodeIdentity;
  private config: NetworkConfig;
  private sharedKey: string;
  private connectedWorkers: Map<string, WorkerConnection> = new Map();
  private bannedIPs: Map<string, number> = new Map();
  private processedMessageIds: Set<string> = new Set();
  private heartbeatIntervals: Map<string, ReturnType<typeof setInterval>> = new Map();
  private heartbeatTimeouts: Map<string, ReturnType<typeof setInterval>> = new Map();
  private pendingAuth: Map<WebSocket, {
    resolve: (value: NodeStatus) => void;
    reject: (error: Error) => void;
    timeout: ReturnType<typeof setTimeout>;
  }> = new Map();
  private wss: WebSocketServer | null = null;
  private nodeMetrics: Map<string, NodeMetrics> = new Map();
  private pausedStreams: Set<string> = new Set();

  constructor(
    role: NodeRole,
    identity: NodeIdentity,
    config: NetworkConfig
  ) {
    super();
    this.role = role;
    this.identity = identity;
    this.config = config;
    this.sharedKey = this.resolveSharedKey(config);
  }

  get identity_(): NodeIdentity {
    return this.identity;
  }

  private resolveSharedKey(config: NetworkConfig): string {
    const key = config.security.sharedKey;
    if (key.startsWith('env:')) {
      const envVar = key.replace('env:', '');
      const value = process.env[envVar];
      if (!value) {
        throw new Error(`Network key missing: environment variable '${envVar}' is not set`);
      }
      return value;
    }
    return key;
  }

  private isCompressionEnabled(): boolean {
    return this.config.compression?.enabled === true;
  }

  private validateTLS(address: string): void {
    /**
     * MD-014 WP-07 — this used a `require()` in ESM source.
     *
     * `require` does not exist in an ES module, so the refusal did not report INSECURE_CONNECTION: it threw
     * `ReferenceError: require is not defined`. The security check still refused the connection, so it did not
     * fail open — but the operator got a stack trace instead of the reason and the fix, which is precisely the
     * case ExplainableError exists for.
     */
    if (this.config.security.requireTLS && address.startsWith('ws://')) {
      throw new ExplainableError({
        code: 'INSECURE_CONNECTION',
        title: 'TLS Required',
        message: 'Use wss:// instead of ws://',
        fixes: ['Enable TLS on worker', 'Use wss:// endpoint'],
      });
    }
  }

  private _getAdaptiveTimeout(baseTimeout: number, nodeId: string): number {
    if (!this.config.heartbeat?.adaptive) return baseTimeout;

    const metrics = this.nodeMetrics.get(nodeId);
    if (!metrics || metrics.avgLatencyMs === 0) return baseTimeout;

    const minTimeout = this.config.heartbeat.minTimeoutMs || 2000;
    const maxTimeout = this.config.heartbeat.maxTimeoutMs || 30000;

    const calculatedTimeout = Math.round(metrics.avgLatencyMs * 3);
    return Math.max(minTimeout, Math.min(maxTimeout, calculatedTimeout));
  }

  private updateNodeMetrics(
    nodeId: string,
    success: boolean,
    latencyMs: number
  ): void {
    let metrics = this.nodeMetrics.get(nodeId);

    if (!metrics) {
      metrics = {
        nodeId,
        successCount: 0,
        failureCount: 0,
        totalLatencyMs: 0,
        lastLatencyMs: latencyMs,
        successRate: 0,
        errorRate: 0,
        avgLatencyMs: latencyMs,
        rollingLatencies: [],
        lastUpdated: Date.now(),
      };
      this.nodeMetrics.set(nodeId, metrics);
    }

    if (success) {
      metrics.successCount++;
    } else {
      metrics.failureCount++;
    }

    metrics.totalLatencyMs += latencyMs;
    metrics.lastLatencyMs = latencyMs;

    metrics.rollingLatencies.push(latencyMs);
    if (metrics.rollingLatencies.length > ROLLING_WINDOW_SIZE) {
      metrics.rollingLatencies.shift();
    }

    const totalRequests = metrics.successCount + metrics.failureCount;
    metrics.successRate = metrics.successCount / totalRequests;
    metrics.errorRate = metrics.failureCount / totalRequests;

    const rollingSum = metrics.rollingLatencies.reduce((a, b) => a + b, 0);
    metrics.avgLatencyMs = Math.round(rollingSum / metrics.rollingLatencies.length);

    metrics.lastUpdated = Date.now();

    const worker = this.connectedWorkers.get(nodeId);
    if (worker) {
      worker.status.metrics = { ...metrics };
      worker.status.score = this.calculateNodeScore(metrics, worker.status.capabilities.currentLoad);
    }
  }

  private calculateNodeScore(metrics: NodeMetrics, currentLoad: number): number {
    const successScore = metrics.successRate * 30;
    const errorPenalty = metrics.errorRate * 20;
    const latencyPenalty = metrics.avgLatencyMs * 0.05;
    const loadPenalty = currentLoad * 10;

    return Math.max(0, Math.min(100, successScore - errorPenalty - latencyPenalty - loadPenalty));
  }

  pauseStream(taskId: string): void {
    this.pausedStreams.add(taskId);
  }

  resumeStream(taskId: string): void {
    this.pausedStreams.delete(taskId);
  }

  isStreamPaused(taskId: string): boolean {
    return this.pausedStreams.has(taskId);
  }

  getNodeMetrics(nodeId: string): NodeMetrics | undefined {
    return this.nodeMetrics.get(nodeId);
  }

  getAllNodeMetrics(): Map<string, NodeMetrics> {
    return new Map(this.nodeMetrics);
  }

  recordTaskResult(nodeId: string, success: boolean, latencyMs: number): void {
    this.updateNodeMetrics(nodeId, success, latencyMs);
  }

  /**
   * MD-014 WP-07 — the controller side existed as an event emission only.
   *
   * `startController` announced a port and opened nothing, so a controller could "start" successfully while no
   * worker could ever connect to it. It now listens, with the same TLS rule the dial side enforces: a
   * controller told to require TLS must not accept plaintext, so it refuses to start without a certificate
   * rather than accepting `ws://` while believing it is secure.
   */
  async startController(port?: number): Promise<void> {
    if (this.role !== 'controller') {
      throw new Error('Cannot start controller on a worker node');
    }

    const resolvedPort = port ?? this.config.worker?.port ?? 7890;
    const host = this.config.worker?.host ?? '0.0.0.0';
    const tls = this.resolveTlsOptions();

    return new Promise((resolve, reject) => {
      /**
       * An explicit HTTPS server, not TLS options handed to `ws`.
       *
       * Passing `key`/`cert` to `WebSocketServer` alongside `port` does not create a TLS listener in the
       * version in use: the socket came back unencrypted and a plaintext client completed the upgrade while
       * the controller believed it required TLS. Constructing the HTTPS server here makes the transport
       * unambiguous — a plaintext client fails the TLS handshake and never reaches HTTP.
       */
      const httpsServer = tls === undefined ? undefined : createHttpsServer(tls);
      const wss =
        httpsServer === undefined
          ? new WebSocketServer({ host, port: resolvedPort })
          : // `ws` refuses `server` together with `host`/`port`/`path`: the HTTPS server owns the bind.
            new WebSocketServer({ server: httpsServer });

      if (httpsServer !== undefined) httpsServer.listen(resolvedPort, host);
      wss.on('listening', () => {
        this.wss = wss;
        this.emit('network:controller-started', { port: resolvedPort, host, tls: tls !== undefined });
        resolve();
      });

      wss.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE') {
          reject(new Error(`Port ${resolvedPort} is already in use — is another eamilos controller already running?`));
        } else {
          reject(err);
        }
      });

      wss.on('connection', (socket: WebSocket, request: http.IncomingMessage, ...rest: unknown[]) => {
        /**
         * MD-014 WP-07 — a TLS controller must not accept a plaintext client.
         *
         * `ws` completes the HTTP upgrade and THEN emits `connection`. With a `server` option the socket is
         * already a TLSSocket; without one, the same `WebSocketServer` happily serves a plaintext upgrade. A
         * plaintext client therefore reached this handler and only failed later at authentication — and since
         * authentication is a capability check, not a confidentiality check, the downgrade would be invisible
         * to the message layer. Refusing here is the only place the transport can be inspected.
         */
        if (tls !== undefined) {
          const underlying = (request.socket as { encrypted?: boolean }).encrypted;
          // Belt and braces: with an HTTPS server this is always true, and if it ever is not, the connection
          // is refused rather than served in plaintext under a TLS-required policy.
          if (underlying !== true) {
            this.emit('network:plaintext-refused', {
              remoteAddress: request.socket.remoteAddress,
              reason: 'controller requires TLS but the client connected in plaintext',
            });
            socket.close(1002, 'TLS required');
            return;
          }
        }
        void rest;
        this.handleIncomingConnection(socket, request);
      });
    });
  }

  /**
   * TLS options for the server side, read from the certificate paths the config already declared.
   *
   * `requireTLS` without a certificate is a configuration contradiction: the operator asked for confidentiality
   * and supplied nothing to provide it with. Refusing is the only honest answer — silently serving plaintext
   * under `requireTLS: true` would be a downgrade that reports itself as secure.
   */
  private resolveTlsOptions(): { cert: Buffer; key: Buffer } | undefined {
    const certPath = this.config.security.tlsCertPath;
    const keyPath = this.config.security.tlsKeyPath;
    if (certPath === undefined && keyPath === undefined) {
      if (this.config.security.requireTLS) {
        throw new Error(
          'security.requireTLS is set but no tlsCertPath/tlsKeyPath is configured: refusing to serve plaintext ' +
            'while claiming to require TLS. Supply a certificate or unset requireTLS.',
        );
      }
      return undefined;
    }
    if (certPath === undefined || keyPath === undefined) {
      throw new Error('tlsCertPath and tlsKeyPath must both be configured, or neither.');
    }
    return { cert: readFileSync(certPath), key: readFileSync(keyPath) };
  }

  async startWorker(port?: number): Promise<void> {
    if (this.role !== 'worker') {
      throw new Error('Cannot start worker on a controller node');
    }

    const resolvedPort = port || this.config.worker?.port || 7890;
    const host = this.config.worker?.host || '0.0.0.0';

    return new Promise((resolve, reject) => {
      /**
       * The worker listens with the same transport rule as the controller: a worker told to require TLS serves
       * TLS, and does not come up in plaintext because the option was only checked on the dial side.
       */
      const tls = this.resolveTlsOptions();
      const httpsServer = tls === undefined ? undefined : createHttpsServer(tls);
      const wss =
        httpsServer === undefined
          ? new WebSocketServer({ host, port: resolvedPort })
          : // `ws` refuses `server` together with `host`/`port`/`path`: the HTTPS server owns the bind.
            new WebSocketServer({ server: httpsServer });
      if (httpsServer !== undefined) httpsServer.listen(resolvedPort, host);

      wss.on('listening', () => {
        this.wss = wss;
        this.emit('network:worker-started', { port: resolvedPort, host, tls: tls !== undefined });
        resolve();
      });

      wss.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE') {
          reject(new Error(`Port ${resolvedPort} is already in use — is another eamilos worker already running?`));
        } else {
          reject(err);
        }
      });

      wss.on('connection', (socket: WebSocket, request: http.IncomingMessage) => {
        this.handleIncomingConnection(socket, request);
      });
    });
  }

  async connectToWorker(address: string, name?: string): Promise<NodeStatus> {
    this.validateTLS(address);

    return new Promise((resolve, reject) => {
      const socket = new WebSocket(address);

      const timeout = setTimeout(() => {
        if (this.pendingAuth.has(socket)) {
          this.pendingAuth.delete(socket);
          socket.close();
          reject(new Error(`Connection timeout to ${address}`));
        }
      }, 10000);

      this.pendingAuth.set(socket, { resolve, reject, timeout });

      socket.on('open', () => {
        const challenge = generateChallenge();
        const challengeMsg: NetworkMessage = {
          protocolVersion: 1,
          messageId: generateUUID(),
          timestamp: Date.now(),
          type: 'auth:challenge',
          from: this.identity.id,
          to: '',
          payload: {
            challenge,
            controllerNodeId: this.identity.id,
            protocolVersion: 1,
          } as AuthChallengePayload,
        };
        socket.send(serializeMessageToString(challengeMsg, this.sharedKey, this.isCompressionEnabled()));
      });

      socket.on('message', (data: RawData) => {
        const text = Array.isArray(data)
          ? Buffer.concat(data).toString('utf-8')
          : data.toString('utf-8');
        this.handleMessage(socket as unknown as { on: EventHandler; send: (data: string) => void; close: () => void }, text, address);
      });

      socket.on('error', (err: Error) => {
        if (this.pendingAuth.has(socket)) {
          clearTimeout(this.pendingAuth.get(socket)!.timeout);
          this.pendingAuth.delete(socket);
          reject(err);
        }
      });

      socket.on('close', () => {
        this.emit('network:socket-closed', { address });
      });
    });
  }

  handleIncomingConnection(socket: unknown, request?: http.IncomingMessage | { socket?: { remoteAddress?: string; getPeerCertificate?: () => unknown } }): void {
    const remoteIP = (request as http.IncomingMessage)?.socket?.remoteAddress
      || (request as { socket?: { remoteAddress?: string } })?.socket?.remoteAddress
      || 'unknown';

    if (this.isIPBanned(remoteIP)) {
      this.emit('network:connection-rejected', { reason: 'IP banned', ip: remoteIP });
      return;
    }

    if (this.config.security.trustedFingerprints?.length) {
      const cert = (request as http.IncomingMessage)?.socket;
      const fingerprint = this._extractFingerprint(cert);
      if (!this._validateCertificateFingerprint(fingerprint)) {
        this.emit('network:connection-rejected', { reason: 'Invalid TLS fingerprint', ip: remoteIP });
        return;
      }
    }

    this.setupSocketHandlers(socket as unknown as { on: EventHandler; send: (data: string) => void; close: () => void }, remoteIP);
  }

  private _extractFingerprint(cert: unknown): string | undefined {
    if (!cert || typeof cert !== 'object') return undefined;
    const certObj = cert as { getPeerCertificate?: () => { fingerprintSHA256?: string } };
    if (typeof certObj.getPeerCertificate === 'function') {
      const peerCert = certObj.getPeerCertificate();
      return peerCert?.fingerprintSHA256;
    }
    return undefined;
  }

  private _validateCertificateFingerprint(fingerprint: string | undefined): boolean {
    const trusted = this.config.security.trustedFingerprints || [];
    if (trusted.length === 0) return true;
    if (!fingerprint) return false;
    return trusted.includes(fingerprint);
  }

  private setupSocketHandlers(socket: { on: EventHandler; send: (data: string) => void; close: () => void }, remoteIP: string): void {
    socket.on('message', (data: unknown) => {
      const text = this.normalizeRawData(data);
      this.handleMessage(socket, text, remoteIP);
    });

    socket.on('close', () => {
      this.emit('network:socket-closed', { remoteIP });
    });
  }

  private normalizeRawData(data: unknown): string {
    if (Buffer.isBuffer(data)) {
      return data.toString('utf-8');
    }
    if (Array.isArray(data)) {
      return Buffer.concat(data as Buffer[]).toString('utf-8');
    }
    if (data instanceof ArrayBuffer) {
      return Buffer.from(data).toString('utf-8');
    }
    return String(data);
  }

  private async handleMessage(socket: { on: EventHandler; send: (data: string) => void; close: () => void }, data: unknown, remoteIP: string): Promise<void> {
    const rawMessage = parseMessage(data as string);
    if (!rawMessage) {
      this.emit('network:invalid-message', { issues: ['Failed to parse message'] });
      return;
    }

    const message = rawMessage as NetworkMessage;

    if (this.processedMessageIds.has(message.messageId)) {
      return;
    }
    this.processedMessageIds.add(message.messageId);

    if (message.type === 'auth:response') {
      this.handleAuthResponse(socket, message, remoteIP);
      return;
    }

    if (this.config.security.requireSignedMessages && message.type !== 'auth:challenge') {
      if (!verifyMessage(message, this.sharedKey)) {
        this.emit('network:signature-failed', {
          messageId: message.messageId,
          type: message.type,
          from: message.from,
        });
        return;
      }
    }

    const validation = validateMessage(message);
    if (!validation.valid) {
      this.emit('network:invalid-message', { issues: validation.issues });
      return;
    }

    switch (message.type) {
      case 'auth:challenge':
        void this.handleAuthChallenge(socket, message);
        break;
      case 'auth:result':
        this.handleAuthResult(socket as WebSocket, message);
        break;
      case 'heartbeat:ping':
        this.handleHeartbeatPing(socket, message);
        break;
      case 'task:stream':
        this.handleTaskStream(message);
        break;
      case 'task:pause':
        this.handleTaskPause(message);
        break;
      case 'task:resume':
        this.handleTaskResume(message);
        break;
      case 'task:rejected':
        this.handleTaskRejected(message);
        break;
      case 'task:result':
        this.handleTaskResult(message);
        break;
      case 'task:error':
        this.handleTaskError(message);
        break;
      case 'task:assign': {
        const { TaskExecutor } = await import('./TaskExecutor.js');
        const executor = new TaskExecutor(this);
        void executor.execute(
          message.payload as import('./types.js').RemoteTaskPayload,
          socket
        );
        break;
      }
      case 'control:disconnect':
        this.handleDisconnect(message);
        break;
      default:
        this.emit(`message:${message.type}`, message);
    }
  }

  private handleTaskPause(message: NetworkMessage): void {
    const payload = message.payload as TaskPausePayload;
    this.pauseStream(payload.taskId);
    this.emit('task:pause', payload);
  }

  private handleTaskResume(message: NetworkMessage): void {
    const payload = message.payload as TaskResumePayload;
    this.resumeStream(payload.taskId);
    this.emit('task:resume', payload);
  }

  private handleTaskStream(message: NetworkMessage): void {
    const payload = message.payload as TaskStreamPayload;
    this.emit('task:stream', payload);

    if (payload.isComplete) {
      this.emit('task:stream-complete', { taskId: payload.taskId });
    }
  }

  private handleTaskRejected(message: NetworkMessage): void {
    const payload = message.payload as TaskRejectedPayload;
    this.emit('task:rejected', payload);
  }

  private async handleAuthChallenge(
    socket: { on: EventHandler; send: (data: string) => void; close: () => void },
    message: NetworkMessage
  ): Promise<void> {
    const challenge = (message.payload as AuthChallengePayload).challenge;
    const response = createHMAC('sha256', this.sharedKey, challenge);
    const capabilities = await NodeCapabilityScanner.scan();

    const responseMsg: NetworkMessage = {
      protocolVersion: 1,
      messageId: generateUUID(),
      timestamp: Date.now(),
      type: 'auth:response',
      from: this.identity.id,
      to: message.from,
      payload: {
        response,
        workerNodeId: this.identity.id,
        workerName: this.identity.name,
        protocolVersion: 1,
        capabilities,
      } as AuthResponsePayload,
    };

    socket.send(serializeMessageToString(responseMsg));
  }

  private handleAuthResponse(
    socket: { on: EventHandler; send: (data: string) => void; close: () => void },
    message: NetworkMessage,
    remoteIP: string
  ): void {
    const payload = message.payload as AuthResponsePayload;
    const sessionId = generateUUID();

    const nodeStatus: NodeStatus = {
      identity: {
        id: payload.workerNodeId,
        name: payload.workerName,
        role: 'worker',
        version: '',
        startedAt: Date.now(),
      },
      capabilities: payload.capabilities,
      connectionState: 'ready',
      lastHeartbeat: Date.now(),
      activeTasks: [],
      score: 75,
    };

    const authResultMsg: NetworkMessage = {
      protocolVersion: 1,
      messageId: generateUUID(),
      timestamp: Date.now(),
      type: 'auth:result',
      from: this.identity.id,
      to: message.from,
      payload: {
        accepted: true,
        sessionId,
        sessionExpiresAt: Date.now() + this.config.security.sessionTimeoutMs,
      } as AuthResultPayload,
    };

    socket.send(serializeMessageToString(authResultMsg, this.sharedKey, this.isCompressionEnabled()));

    const connection: WorkerConnection = {
      socket,
      nodeId: payload.workerNodeId,
      sessionId,
      address: remoteIP,
      status: nodeStatus,
      connectedAt: Date.now(),
    };

    this.connectedWorkers.set(payload.workerNodeId, connection);
    this.startHeartbeat(socket, payload.workerNodeId);

    this.emit('network:worker-connected', {
      nodeId: payload.workerNodeId,
      name: payload.workerName,
      models: nodeStatus.capabilities.models.map((m) => m.modelId),
      gpus: nodeStatus.capabilities.gpus.map((g) => g.name),
    });

    const pending = this.pendingAuth.get(socket as WebSocket);
    if (pending) {
      clearTimeout(pending.timeout);
      this.pendingAuth.delete(socket as WebSocket);
      pending.resolve(nodeStatus);
    }
  }

  private handleAuthResult(socket: WebSocket, message: NetworkMessage): void {
    const payload = message.payload as AuthResultPayload;
    if (!payload.accepted) {
      this.emit('network:auth-rejected', {
        reason: payload.reason || 'Authentication rejected by controller',
      });
      return;
    }

    this.identity = {
      ...this.identity,
      id: this.identity.id,
    };

    this.emit('network:auth-accepted', {
      sessionId: payload.sessionId,
      sessionExpiresAt: payload.sessionExpiresAt,
    });
  }

  private handleHeartbeatPing(socket: { on: EventHandler; send: (data: string) => void; close: () => void }, message: NetworkMessage): void {
    const pongMsg: NetworkMessage = {
      protocolVersion: 1,
      messageId: generateUUID(),
      timestamp: Date.now(),
      type: 'heartbeat:pong',
      from: this.identity.id,
      to: message.from,
      payload: { timestamp: Date.now() },
    };

    socket.send(serializeMessageToString(pongMsg, this.sharedKey, this.isCompressionEnabled()));

    const worker = this.connectedWorkers.get(message.from);
    if (worker) {
      worker.status.lastHeartbeat = Date.now();
    }
  }

  private handleTaskResult(message: NetworkMessage): void {
    this.emit('distribution:task-result', message.payload);
  }

  private handleTaskError(message: NetworkMessage): void {
    this.emit('distribution:task-error', message.payload);
  }

  private handleDisconnect(message: NetworkMessage): void {
    const worker = this.connectedWorkers.get(message.from);
    if (worker) {
      this.emit('network:worker-disconnected', {
        nodeId: message.from,
        name: worker.status.identity.name,
        reason: 'Disconnect requested',
        activeTasks: worker.status.activeTasks,
      });
      this.connectedWorkers.delete(message.from);
    }
  }

  private startHeartbeat(socket: { on: EventHandler; send: (data: string) => void; close: () => void }, nodeId: string): void {
    const interval = setInterval(() => {
      const pingMsg: NetworkMessage = {
        protocolVersion: 1,
        messageId: generateUUID(),
        timestamp: Date.now(),
        type: 'heartbeat:ping',
        from: this.identity.id,
        to: nodeId,
        payload: { timestamp: Date.now() },
      };

      socket.send(serializeMessageToString(pingMsg, this.sharedKey, this.isCompressionEnabled()));
    }, this.config.heartbeat.intervalMs);

    this.heartbeatIntervals.set(nodeId, interval);

    const checkInterval = setInterval(() => {
      const worker = this.connectedWorkers.get(nodeId);
      if (!worker) {
        clearInterval(checkInterval);
        clearInterval(interval);
        return;
      }

      const timeSinceLastHeartbeat = Date.now() - worker.status.lastHeartbeat;
      const adaptiveTimeout = this._getAdaptiveTimeout(this.config.heartbeat.timeoutMs, nodeId);
      const missedThreshold = adaptiveTimeout * this.config.heartbeat.missedBeforeDisconnect;

      if (timeSinceLastHeartbeat > missedThreshold) {
        if (timeSinceLastHeartbeat > missedThreshold * 2) {
          clearInterval(checkInterval);
          clearInterval(interval);
          this.handleNodeDisconnect(nodeId, 'heartbeat timeout');
        } else {
          worker.status.degraded = true;
          this.emit('network:node-degraded', { nodeId, reason: 'missed heartbeats', timeSinceLastHeartbeat });
        }
      }
    }, this.config.heartbeat.intervalMs);

    this.heartbeatTimeouts.set(nodeId, checkInterval);
  }

  private handleNodeDisconnect(nodeId: string, reason: string): void {
    const worker = this.connectedWorkers.get(nodeId);
    if (!worker) return;

    worker.status.connectionState = 'disconnected';

    const interval = this.heartbeatIntervals.get(nodeId);
    if (interval) {
      clearInterval(interval);
      this.heartbeatIntervals.delete(nodeId);
    }

    const timeout = this.heartbeatTimeouts.get(nodeId);
    if (timeout) {
      clearInterval(timeout);
      this.heartbeatTimeouts.delete(nodeId);
    }

    this.emit('network:worker-disconnected', {
      nodeId,
      name: worker.status.identity.name,
      reason,
      activeTasks: worker.status.activeTasks,
    });

    this.connectedWorkers.delete(nodeId);
  }

  private isIPBanned(ip: string): boolean {
    const banExpiry = this.bannedIPs.get(ip);
    if (!banExpiry) return false;
    if (Date.now() > banExpiry) {
      this.bannedIPs.delete(ip);
      return false;
    }
    return true;
  }

  sendMessage(socket: unknown, type: NetworkMessageType, payload: unknown, to?: string): void {
    const ws = socket as { send: (data: string) => void };
    const message: NetworkMessage = {
      protocolVersion: 1,
      messageId: generateUUID(),
      timestamp: Date.now(),
      type,
      from: this.identity.id,
      to: to || '',
      payload,
    };

    ws.send(serializeMessageToString(
      message,
      this.config.security.requireSignedMessages ? this.sharedKey : undefined,
      this.isCompressionEnabled()
    ));
  }

  getConnectedWorkers(): NodeStatus[] {
    return Array.from(this.connectedWorkers.values()).map((w) => w.status);
  }

  getWorkerConnection(nodeId: string): WorkerConnection | null {
    return this.connectedWorkers.get(nodeId) || null;
  }

  hasWorkers(): boolean {
    return this.connectedWorkers.size > 0;
  }

  getNetworkCapacity(): NetworkCapacity {
    const totalModels = new Set<string>();
    let totalGPUs = 0;
    let totalRAM = 0;
    let totalSlots = 0;
    let usedSlots = 0;

    for (const worker of this.connectedWorkers.values()) {
      if (worker.status.connectionState !== 'ready' && worker.status.connectionState !== 'busy') {
        continue;
      }

      for (const model of worker.status.capabilities.models) {
        totalModels.add(model.modelId);
      }
      totalGPUs += worker.status.capabilities.gpus.filter((g) => g.available).length;
      totalRAM += worker.status.capabilities.availableRAMBytes;
      totalSlots += worker.status.capabilities.maxConcurrentTasks;
      usedSlots += worker.status.capabilities.currentLoad;
    }

    return {
      connectedNodes: this.connectedWorkers.size,
      readyNodes: Array.from(this.connectedWorkers.values()).filter(
        (w) => w.status.connectionState === 'ready'
      ).length,
      totalModels: Array.from(totalModels),
      totalGPUs,
      totalRAMBytes: totalRAM,
      totalTaskSlots: totalSlots,
      usedTaskSlots: usedSlots,
      availableTaskSlots: totalSlots - usedSlots,
    };
  }

  async shutdown(): Promise<void> {
    for (const [nodeId, worker] of this.connectedWorkers) {
      if (worker.socket) {
        this.sendMessage(worker.socket, 'control:disconnect', { reason: 'controller shutting down' }, nodeId);
      }
    }

    for (const interval of this.heartbeatIntervals.values()) {
      clearInterval(interval);
    }

    for (const timeout of this.heartbeatTimeouts.values()) {
      clearInterval(timeout);
    }

    this.heartbeatIntervals.clear();
    this.heartbeatTimeouts.clear();
    this.connectedWorkers.clear();

    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }

    for (const [socket, pending] of this.pendingAuth) {
      clearTimeout(pending.timeout);
      socket.close();
    }
    this.pendingAuth.clear();
  }
}

let globalNetworkManager: NetworkManager | null = null;

export function initNetworkManager(
  role: NodeRole,
  identity: NodeIdentity,
  config: NetworkConfig
): NetworkManager {
  globalNetworkManager = new NetworkManager(role, identity, config);
  return globalNetworkManager;
}

export function getNetworkManager(): NetworkManager | null {
  return globalNetworkManager;
}
