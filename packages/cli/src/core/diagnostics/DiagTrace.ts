/**
 * Opt-in execution trace for cross-platform diagnosis (MD-018 L1).
 *
 * Default off: nothing is written unless `EAMILOS_DIAG=1`. Every row is a single JSON line on
 * stderr (and, when `EAMILOS_DIAG_FILE` is set, appended synchronously to that file so a marker
 * survives even if the process is killed while the event loop is blocked).
 *
 * Monotonic elapsed time comes from `process.hrtime.bigint()`; `ts` is wall time and is recorded
 * only as a correlation aid, never as a duration.
 *
 * Callers must pass only bounded, non-sensitive extras. Never pass prompts, mission or task ids,
 * file paths, environment values, tokens or raw stderr: the trace is uploaded as a CI artifact.
 */

import { appendFileSync } from 'node:fs';

export const DIAG_PREFIX = '[EAMILOS_DIAG] ';

/** A single phase can repeat once per iteration; keep the trace bounded. */
const MAX_ROWS_PER_PHASE = 40;
const MAX_TOTAL_ROWS = 400;
const MAX_RESOURCES = 100;

const startNs = process.hrtime.bigint();
const phaseCounts = new Map<string, number>();
let totalRows = 0;
let samplerInstalled = false;

export function diagEnabled(): boolean {
  return process.env.EAMILOS_DIAG === '1';
}

/** Milliseconds since this module was loaded, from a monotonic clock. */
export function diagElapsedMs(): number {
  const ms = Number(process.hrtime.bigint() - startNs) / 1e6;
  return Math.round(ms * 10) / 10;
}

export function diagActiveResources(): string[] {
  try {
    if (typeof process.getActiveResourcesInfo !== 'function') return [];
    return process.getActiveResourcesInfo().slice(0, MAX_RESOURCES);
  } catch {
    return [];
  }
}

/**
 * Emit one trace row. Never throws: diagnostics must not change execution.
 */
export function diagTrace(phase: string, extra: Record<string, unknown> = {}): void {
  if (!diagEnabled()) return;
  const seen = phaseCounts.get(phase) ?? 0;
  if (seen >= MAX_ROWS_PER_PHASE || totalRows >= MAX_TOTAL_ROWS) return;
  phaseCounts.set(phase, seen + 1);
  totalRows += 1;

  let line: string;
  try {
    line = DIAG_PREFIX + JSON.stringify({
      ...extra,
      ts: Date.now(),
      elapsedMs: diagElapsedMs(),
      pid: process.pid,
      phase,
      resources: diagActiveResources(),
    });
  } catch {
    // An unserialisable extra is a caller bug; it must not break the command.
    return;
  }

  try {
    process.stderr.write(line + '\n');
  } catch {
    // stderr may already be closed during shutdown.
  }

  const file = process.env.EAMILOS_DIAG_FILE;
  if (file) {
    try {
      appendFileSync(file, line.slice(DIAG_PREFIX.length) + '\n');
    } catch {
      // The sink is unavailable; the stderr copy above is the fallback.
    }
  }
}

/**
 * Sample active resources at fixed offsets so a hang can be attributed to a handle type.
 *
 * Timers are unref'ed: they never keep the process alive, and a blocked event loop simply means
 * the samples are absent - itself the evidence that the process is stuck synchronously.
 */
export function installDiagResourceSampler(offsetsMs: readonly number[] = [30_000, 90_000, 150_000]): void {
  if (!diagEnabled() || samplerInstalled) return;
  samplerInstalled = true;
  for (const offset of offsetsMs) {
    try {
      const timer = setTimeout(() => diagTrace('sample.resources', { sampleAtMs: offset }), offset);
      timer.unref();
    } catch {
      // Sampling is best-effort.
    }
  }
}
