/**
 * EAM-P06 CP-12 — read the checkpoint ids already on disk.
 *
 * Deliberately tiny and read-only. `CheckpointStore` owns creation; this only answers "what durable
 * evidence exists?" for startup recovery. Ids are derived from filenames (the P05-D-09 lesson: a
 * cache keyed on something that never changes is a permanent miss) rather than by parsing content,
 * so a corrupt checkpoint is still *counted* rather than silently skipped.
 */

import { readdirSync } from 'node:fs';
import { join } from 'node:path';

export async function readCheckpointIds(stateDir: string): Promise<string[]> {
  try {
    const dir = join(stateDir, '.eamilos', 'checkpoints');
    return readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .sort();
  } catch {
    return [];
  }
}
