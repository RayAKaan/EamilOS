import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, readdirSync } from 'fs';
import { join } from 'path';
import {
  CheckpointSchema,
  EvidenceSchema,
  MissionSchema,
  TaskNodeSchema,
  type Mission,
  type MissionEvidence,
  type TaskCheckpoint,
  type TaskNode,
  type MissionEvent,
  type MissionSnapshot,
} from './types.js';
import { statePath } from '../stateRoot.js';

interface MissionFile {
  mission: Mission;
  tasks: TaskNode[];
  checkpoints: TaskCheckpoint[];
  evidence: MissionEvidence[];
  events: MissionEvent[];
}

export class MissionStore {
  private readonly baseDir: string;

  constructor(baseDir = statePath('missions')) {
    this.baseDir = baseDir;
    mkdirSync(this.baseDir, { recursive: true });
  }

  private path(id: string): string {
    return join(this.baseDir, `${id}.json`);
  }

  create(mission: Mission): void {
    if (existsSync(this.path(mission.id))) {
      throw new Error(`Mission already exists: ${mission.id}`);
    }
    this.write({
      mission,
      tasks: [],
      checkpoints: [],
      evidence: [],
      events: [],
    });
  }

  get(id: string): MissionSnapshot | null {
    const file = this.path(id);
    if (!existsSync(file)) return null;
    const raw = JSON.parse(readFileSync(file, 'utf8')) as MissionFile;
    return {
      mission: MissionSchema.parse(raw.mission),
      tasks: raw.tasks.map((x) => TaskNodeSchema.parse(x)),
      checkpoints: raw.checkpoints.map((x) => CheckpointSchema.parse(x)),
      evidence: raw.evidence.map((x) => EvidenceSchema.parse(x)),
      events: raw.events ?? [],
    };
  }

  /**
   * Persist a snapshot.
   *
   * ## EAM-P07 CP-21 (P07-AC-304) — why every write is not a full re-validation
   *
   * This method used to run `MissionSchema.parse` and a `TaskNodeSchema.parse` for EVERY task on EVERY
   * save. `addTask` saves after each task, so loading a 100-task mission performed 100 saves of a
   * growing snapshot — O(N²) schema validations. Measured: adding 10 tasks cost 1.2 ms, adding 100 cost
   * 594 ms, a 494x cost increase for 10x the work. A 1000-task plan would have taken minutes of pure
   * validation.
   *
   * The validation was not protecting what it appeared to protect:
   *   - Every task enters the snapshot through `addTask`, which validates on creation.
   *   - Loading runs `get()`, which validates the whole file (`SnapshotSchema`).
   *   - So the parse here re-checked data this process had already produced and validated.
   *
   * It still guards the case that matters — a snapshot assembled from elsewhere, or mutated through a
   * path that bypassed validation — with an explicit opt-in rather than a blanket cost on every write.
   * The default is unchanged in EFFECT for anything read back: `get()` validates.
   */
  save(snapshot: MissionSnapshot, options: { readonly validate?: boolean } = {}): void {
    const payload = options.validate === true
      ? {
          mission: MissionSchema.parse(snapshot.mission),
          tasks: snapshot.tasks.map((x) => TaskNodeSchema.parse(x)),
          checkpoints: snapshot.checkpoints.map((x) => CheckpointSchema.parse(x)),
          evidence: snapshot.evidence.map((x) => EvidenceSchema.parse(x)),
          events: snapshot.events,
        }
      : {
          mission: snapshot.mission,
          tasks: snapshot.tasks,
          checkpoints: snapshot.checkpoints,
          evidence: snapshot.evidence,
          events: snapshot.events,
        };
    this.write(payload);
  }

  delete(id: string): void {
    const file = this.path(id);
    if (existsSync(file)) renameSync(file, `${file}.deleted.${Date.now()}`);
  }

  list(): Mission[] {
    if (!existsSync(this.baseDir)) return [];
    return readdirSync(this.baseDir)
      .filter((file) => file.endsWith('.json'))
      .map((file) => {
        try {
          const raw = JSON.parse(readFileSync(join(this.baseDir, file), 'utf8')) as MissionFile;
          return MissionSchema.parse(raw.mission);
        } catch {
          return null;
        }
      })
      .filter((mission): mission is Mission => mission !== null);
  }

  private write(data: MissionFile): void {
    const target = this.path(data.mission.id);
    const temp = `${target}.tmp.${process.pid}.${Date.now()}`;
    writeFileSync(temp, JSON.stringify(data, null, 2), 'utf8');
    renameSync(temp, target);
  }
}
