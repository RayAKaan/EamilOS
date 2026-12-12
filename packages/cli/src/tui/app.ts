import type { AppModel } from './model.js';
import { loadMissionProjection } from './mission-source.js';
import { statePath } from '../core/stateRoot.js';
import { initialModel } from './model.js';
import { update } from './update.js';
import type { Msg } from './update.js';
import { buildFrame } from './view.js';
import { enterFullScreen, exitFullScreen, getTerminalSize, writeFrame, installCrashRecovery, onResize } from './terminal/surface.js';
import { startInput } from './terminal/input.js';
import type { KeyEvent } from './terminal/input.js';
import { tickSpin } from './theme.js';
import { startConsoleCapture, stopConsoleCapture, drainCapturedLogs } from './services/consoleCapture.js';
import { createAgentRegistry, runAgentDetection, assignCallsigns } from './services/agentDetection.js';
import type { AgentRegistry } from '../core/agents/AgentRegistry.js';
import { runSession } from './services/sessionBridge.js';
import { loadResourceAuthority } from '../core/resources/ResourceAuthority.js';
import { collectDiscoverySignals } from '../core/resources/DiscoveryReadiness.js';
import { readGitHubState } from './services/gitHubState.js';
import { paletteOpen, paletteClose, paletteInput, paletteBackspace, paletteMove } from './palette.js';
import { commandMatches } from './commands/registry.js';
import { executeSlashCommand, isSlashCommand, isShellEscape } from './commands/input.js';
import { detectTerminalCapabilities, terminalCapabilitySummary } from './terminal/capabilities.js';
import { createThemeConfig } from './theme/engine.js';
import { colorDepth } from './theme.js';

const VALID_STRATEGIES = ['single', 'single-fallback', 'fallback', 'swarm', 'manual'];

export function normalizeStrategyForSession(s: string): string {
  return VALID_STRATEGIES.includes(s) ? s : 'single-fallback';
}

export class EamilOSTuiApp {
  private model: AppModel;
  private frameInterval: ReturnType<typeof setInterval> | null = null;
  private logInterval: ReturnType<typeof setInterval> | null = null;
  private stopInput: (() => void) | null = null;
  private stopResize: (() => void) | null = null;
  private running = false;
  private renderScheduled = false;
  private registry: AgentRegistry;
  private promptQueue: string[] = [];
  private activePrompt = false;

  constructor() {
    const size = getTerminalSize();
    this.model = initialModel(size.width, size.height);
    this.registry = createAgentRegistry();
  }

  private dispatch(msg: Msg): void {
    this.model = update(this.model, msg);
    if (this.model.renderRequested) this.scheduleRender();
  }

  /**
   * CP-19 §3.3 — perform a store read and feed the result back through the reducer.
   *
   * The read is asynchronous and the reducer is synchronous and pure, so the I/O lives here. Failure
   * to read is dispatched as `found: false` with its reason rather than swallowed: a TUI that silently
   * shows an empty mission when the store is unreadable is worse than one that says so.
   */
  private async loadMission(missionId?: string): Promise<void> {
    try {
      const projection = loadMissionProjection({
        stateDir: statePath(),
        ...(missionId === undefined ? {} : { missionId }),
      });
      this.dispatch({
        type: 'MISSION_LOADED',
        tasks: projection.data.tasks,
        found: projection.found,
        reason: projection.reason,
        readyNow: projection.readyNow,
      });
    } catch (error) {
      this.dispatch({
        type: 'MISSION_LOADED',
        tasks: [],
        found: false,
        reason: `the mission store could not be read: ${error instanceof Error ? error.message : String(error)}`,
        readyNow: [],
      });
    }
  }

  private getModel(): AppModel { return this.model; }

  private onLog(text: string): void { this.dispatch({ type: 'LOG', text }); }

  private scheduleRender(): void {
    if (this.renderScheduled) return;
    this.renderScheduled = true;
    queueMicrotask(() => {
      this.renderScheduled = false;
      this.model = update(this.model, { type: 'REQUEST_RENDER' });
      this.renderFrame();
    });
  }

  private requestRender(): void { this.dispatch({ type: 'REQUEST_RENDER' }); }

  async start(): Promise<void> {
    const capabilities = detectTerminalCapabilities();
    const theme = createThemeConfig(colorDepth());
    if (capabilities.mode === 'line') {
      this.dispatch({ type: 'SET_NOTIFICATION', text: `Interactive TUI unavailable: ${terminalCapabilitySummary(capabilities)}` });
      this.dispatch({ type: 'SET_APPLICATION_STATE', state: 'stopped' });
      return;
    }

    startConsoleCapture();
    enterFullScreen(capabilities);
    installCrashRecovery();
    this.dispatch({ type: 'SET_NOTIFICATION', text: `EamilOS ${theme.name} · ${theme.motion} motion · ${terminalCapabilitySummary(capabilities)}` });
    this.dispatch({ type: 'SET_APPLICATION_STATE', state: 'ready' });

    this.stopResize = onResize((size) => {
      this.dispatch({ type: 'RESIZE', width: size.width, height: size.height });
    });
    this.stopInput = startInput((event: KeyEvent) => this.handleKey(event));

    this.frameInterval = setInterval(() => {
      this.dispatch({ type: 'TICK' });
      this.scheduleRender();
    }, 50);

    this.logInterval = setInterval(() => {
      for (const log of drainCapturedLogs()) this.dispatch({ type: 'LOG', text: log });
    }, 250);

    this.dispatch({ type: 'DETECTION_START' });
    this.dispatch({ type: 'STATUS_TEXT', text: 'Discovering agents…' });
    void runAgentDetection(this.registry, (entry) => {
      const assigned = assignCallsigns([entry])[0]!;
      this.dispatch({ type: 'AGENT_DISCOVERED', agent: assigned });
    }).then(() => {
      const agents = assignCallsigns(this.registry.getSnapshot().map((agent) => ({
        id: agent.id,
        name: agent.name,
        callsign: agent.id.toUpperCase().slice(0, 4),
        status: agent.status === 'available' ? 'ready' as const : 'not_installed' as const,
        version: agent.version,
        error: agent.error,
      })));
      this.dispatch({ type: 'DETECTION_COMPLETE', agents });
      this.dispatch({ type: 'SET_APPLICATION_STATE', state: 'ready' });
    }).catch((err) => {
      this.dispatch({ type: 'DETECTION_FAILED', error: err instanceof Error ? err.message : String(err) });
      this.dispatch({ type: 'SET_APPLICATION_STATE', state: 'ready' });
    });
  }

  private handleKey(event: KeyEvent): void {
    switch (event.type) {
      case 'char': {
        if (this.model.commandPalette.open) {
          this.dispatch({ type: 'COMMAND_PALETTE_INPUT', char: event.char });
          break;
        }
        if (event.char === '/') {
          this.dispatch({ type: 'COMMAND_PALETTE_OPEN' });
          break;
        }
        if (event.char === '?') {
          this.dispatch({ type: 'SET_NOTIFICATION', text: 'Type / for commands · Enter to send · Esc to close' });
          break;
        }
        this.dispatch({ type: 'INPUT_CHAR', char: event.char });
        break;
      }
      case 'enter': {
        if (this.model.commandPalette.open) {
          // Re-run the same pure command the reducer will run, to see whether it asked for a store
          // read. `execute` is pure, so calling it twice is safe and the two calls cannot disagree.
          const matches = commandMatches(this.model.commandPalette.query, this.model);
          const selected = matches[this.model.commandPalette.selected];
          const effect = selected?.command.execute({ model: this.model, query: this.model.commandPalette.query });
          this.dispatch({ type: 'COMMAND_PALETTE_EXECUTE' });
          if (effect?.type === 'load-mission') void this.loadMission();
          break;
        }
        if (this.model.page === 'decisions') { const id = this.model.decisions.selectedDecisionId; if (id) this.dispatch({ type: 'SELECT_DECISION', decisionId: id }); break; }
        if (this.model.page === 'approvals') { const id = this.model.approvals.selectedApprovalId; if (id) this.dispatch({ type: 'SELECT_APPROVAL', approvalId: id }); break; }
        const prompt = this.model.input.trim();
        if (!prompt) break;
        if (isShellEscape(prompt)) { this.dispatch({ type:'SET_NOTIFICATION', text:'Shell escape is intentionally disabled in the mission prompt.' }); break; }
        if (isSlashCommand(prompt)) {
          const effect = executeSlashCommand(this.model, prompt);
          if (effect?.type === 'page') this.dispatch({ type:'SET_PAGE', page:effect.page });
          else if (effect?.type === 'message') this.dispatch({ type:'SET_NOTIFICATION', text:effect.text });
          else if (!effect) this.dispatch({ type:'SET_NOTIFICATION', text:'Unknown command. Type / to browse commands.' });
          this.dispatch({ type:'INPUT_CLEAR' });
          break;
        }
        this.dispatch({ type: 'INPUT_CLEAR' });
        this.startSession(prompt);
        break;
      }
      case 'backspace': if(this.model.commandPalette.open)this.dispatch({type:'COMMAND_PALETTE_BACKSPACE'}); else this.dispatch({type:'INPUT_BACKSPACE'}); break;
      case 'escape': if(this.model.commandPalette.open){this.dispatch({type:'COMMAND_PALETTE_CLOSE'});break;} this.handleEscape(); break;
      case 'ctrl':
        if (event.key === 'p') { this.dispatch({ type: 'COMMAND_PALETTE_OPEN' }); break; }
        if (event.key === 'o') { this.dispatch({ type: 'TOGGLE_TRANSCRIPT_DENSITY' }); break; }
        if (event.key === 'c') { this.handleCtrlC(); break; }
        if (event.key === 's') this.dispatch({ type: 'TOGGLE_SIDEBAR' });
        else if (event.key === 'l') this.dispatch({ type: 'CLEAR_CHAT' });
        else if (event.key === 'q') this.requestShutdown();
        break;
      case 'tab': {
        const strats = ['single', 'single-fallback', 'fallback', 'swarm', 'manual'] as const;
        const idx = strats.indexOf(this.model.strategy);
        this.dispatch({ type: 'SET_STRATEGY', strategy: strats[(idx + 1) % strats.length]! });
        break;
      }
      case 'right': {
        if (this.model.page === 'graph') { const node=this.model.graph.focus.nodeId; if(node) this.dispatch({type:'GRAPH_TOGGLE_EXPAND',nodeId:node}); }
        break;
      }
      case 'left': {
        if (this.model.page === 'graph') { const node=this.model.graph.focus.nodeId; if(node) this.dispatch({type:'GRAPH_TOGGLE_EXPAND',nodeId:node}); }
        break;
      }
      case 'pageup': this.dispatch({ type: 'SCROLL_UP', lines: 10 }); break;
      case 'pagedown': this.dispatch({ type: 'SCROLL_DOWN', lines: 10 }); break;
      case 'up': {
        if (this.model.commandPalette.open) { this.dispatch({type:'COMMAND_PALETTE_MOVE',delta:-1}); break; }
        if (this.model.page === 'decisions') { const rs=this.model.decisions.records;if(rs.length){const i=Math.max(0,rs.findIndex(d=>d.id===this.model.decisions.selectedDecisionId));this.dispatch({type:'SELECT_DECISION',decisionId:rs[Math.max(0,i-1)]!.id});} }
        else if (this.model.page === 'approvals') { const rs=this.model.approvals.requests;if(rs.length){const i=Math.max(0,rs.findIndex(a=>a.id===this.model.approvals.selectedApprovalId));this.dispatch({type:'SELECT_APPROVAL',approvalId:rs[Math.max(0,i-1)]!.id});} }
        else if (this.model.page === 'graph') { const nodes=this.model.graph.nodes;if(nodes.length){const i=Math.max(0,nodes.findIndex(n=>n.id===this.model.graph.focus.nodeId));this.dispatch({type:'GRAPH_FOCUS',nodeId:nodes[Math.max(0,i-1)]!.id});} }
        else if (this.model.page === 'fleet') { const agents=this.model.fleet.agents;if(agents.length){const i=Math.max(0,agents.findIndex(a=>a.id===this.model.fleet.selectedAgentId));this.dispatch({type:'FLEET_SELECT_AGENT',agentId:agents[Math.max(0,i-1)]!.id});} }
        else this.dispatch({type:'SCROLL_UP',lines:1});
        break;
      }
      case 'down': {
        if (this.model.commandPalette.open) { this.dispatch({type:'COMMAND_PALETTE_MOVE',delta:1}); break; }
        if (this.model.page === 'decisions') { const rs=this.model.decisions.records;if(rs.length){const i=Math.max(0,rs.findIndex(d=>d.id===this.model.decisions.selectedDecisionId));this.dispatch({type:'SELECT_DECISION',decisionId:rs[Math.min(rs.length-1,i+1)]!.id});} }
        else if (this.model.page === 'approvals') { const rs=this.model.approvals.requests;if(rs.length){const i=Math.max(0,rs.findIndex(a=>a.id===this.model.approvals.selectedApprovalId));this.dispatch({type:'SELECT_APPROVAL',approvalId:rs[Math.min(rs.length-1,i+1)]!.id});} }
        else if (this.model.page === 'graph') { const nodes=this.model.graph.nodes;if(nodes.length){const i=Math.max(0,nodes.findIndex(n=>n.id===this.model.graph.focus.nodeId));this.dispatch({type:'GRAPH_FOCUS',nodeId:nodes[Math.min(nodes.length-1,i+1)]!.id});} }
        else if (this.model.page === 'fleet') { const agents=this.model.fleet.agents;if(agents.length){const i=Math.max(0,agents.findIndex(a=>a.id===this.model.fleet.selectedAgentId));this.dispatch({type:'FLEET_SELECT_AGENT',agentId:agents[Math.min(agents.length-1,i+1)]!.id});} }
        else this.dispatch({type:'SCROLL_DOWN',lines:1});
        break;
      }
    }
  }

  private handleEscape(): void {
    if (this.model.running) this.cancelSession();
    else if (this.model.applicationState === 'idle' || this.model.applicationState === 'ready') this.dispatch({ type: 'SET_NOTIFICATION', text: 'Press Ctrl+Q to exit or Ctrl+C to cancel' });
  }

  private handleCtrlC(): void {
    this.dispatch({ type: 'CTRL_C_PRESS' });
    if (this.model.applicationState === 'shutting_down') this.requestShutdown();
  }

  private requestShutdown(): void {
    this.dispatch({ type: 'SET_APPLICATION_STATE', state: 'shutting_down' });
    this.shutdown();
  }

  private async startSession(prompt: string): Promise<void> {
    this.promptQueue.push(prompt);
    if (this.activePrompt) {
      this.dispatch({ type: 'STATUS_TEXT', text: `${this.promptQueue.length} prompt${this.promptQueue.length === 1 ? '' : 's'} queued` });
      return;
    }
    await this.drainPromptQueue();
  }

  private async drainPromptQueue(): Promise<void> {
    if (this.activePrompt) return;
    const prompt = this.promptQueue.shift();
    if (!prompt) return;
    this.activePrompt = true;
    try {
      // EAM-P05 CP-01 (P04-D-02, FD-004 items 4 and 5) — every TUI-originated execution carries the
      // resource authority. If it cannot be built, the reason is logged where the user can see it,
      // and the session runs ungated *knowingly* rather than appearing gated and not being so.
      const discovery = await collectDiscoverySignals();
      const authority = loadResourceAuthority({ workingDir: process.cwd(), discovery });
      if (!authority.available) {
        this.onLog(`Resource routing inactive: ${authority.reason}`);
      }

      await runSession(prompt, this.model.strategy, 'auto', {
        registry: this.registry,
        dispatch: (msg) => this.dispatch(msg),
        getModel: () => this.getModel(),
        onLog: (text) => this.onLog(text),
        ...(authority.available ? { resourceGate: authority.authority.gate } : {}),
      });
    } catch (err) {
      this.dispatch({ type: 'SESSION_ERROR', error: err instanceof Error ? err.message : String(err) });
    } finally {
      this.activePrompt = false;
      if (this.promptQueue.length) queueMicrotask(() => void this.drainPromptQueue());
    }
  }

  private cancelSession(): void { this.dispatch({ type: 'EXECUTION_CANCELLED', reason: 'Cancelled by user' }); }

  private renderFrame(): void { writeFrame(buildFrame(this.model)); }

  private shutdown(): void {
    if (this.frameInterval) { clearInterval(this.frameInterval); this.frameInterval = null; }
    if (this.logInterval) { clearInterval(this.logInterval); this.logInterval = null; }
    if (this.stopInput) { this.stopInput(); this.stopInput = null; }
    if (this.stopResize) { this.stopResize(); this.stopResize = null; }
    stopConsoleCapture();
    exitFullScreen();
  }
}
