import { expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UniversalAgentRuntime } from './AgentRuntime.js';
import { UNIVERSAL_AGENT_CATALOG } from './catalog.js';
import { ExecutionStore } from './ExecutionStore.js';

it('finishes an argv turn that requires EOF before processing its prompt', async () => {
  const workingDir = mkdtempSync(join(tmpdir(), 'l3-turn-'));
  try {
    const script = join(workingDir, 'turn.cjs');
    writeFileSync(script, `
      process.stdin.resume();
      process.stdin.once('end', () => {
        require('node:fs').writeFileSync('result.txt', process.argv[2]);
        console.log('processed');
      });
    `);
    const definition = UNIVERSAL_AGENT_CATALOG.find(entry => entry.id === 'opencode')!;
    const runtime = new UniversalAgentRuntime({
      ...definition, runArgs: (prompt) => [script, prompt],
    }, { executable: process.execPath, workingDir, store: new ExecutionStore(join(workingDir, 'runs.json')) });
    const prompt = 'a single argument with spaces';
    const response = await runtime.execute({
      id: 'turn', sessionId: 'turn', mode: 'execution', prompt, systemPrompt: '', workingDir, timeoutMs: 10000,
    });
    expect(response.success).toBe(true);
    expect(readFileSync(join(workingDir, 'result.txt'), 'utf8')).toBe(prompt);
  } finally {
    rmSync(workingDir, { recursive: true, force: true, maxRetries: 5 });
  }
}, 20000);
