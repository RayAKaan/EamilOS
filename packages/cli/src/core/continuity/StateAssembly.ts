import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MissionSnapshot } from '../mission/types.js';
import {
  buildEngineeringState,
  type Constraint,
  type EngineeringState,
  type GitRef,
  type Provenance,
  type TaskRef,
  type WorkspaceRef,
} from './EngineeringState.js';

/**
 * EAM-P05 CP-03 — assemble the canonical state from the authorities that already exist.
 *
 * ## Why assembly lives apart from the schema
 *
 * `EngineeringState.ts` is a pure data contract with no imports of the runtime. This module is the
 * impure half: it reads `MissionEngine`, the filesystem and `git`. Keeping them separate is what lets
 * the schema be tested without a repository and the assembly be tested without inventing a mission.
 *
 * ## The rule this module obeys
 *
 * Every field it fills is **read**, never computed from what would be convenient. If git is not
 * available the `git` field is `null` — not a zeroed object, not a guess at the branch name. If a file
 * cannot be read its hash is absent, not the hash of an empty string. A fabricated value in this
 * record becomes an instruction to the next harness, and a wrong instruction is worse than a gap.
 */

export interface AssembleOptions {
  missionId: string;
  objective: string;
  /** Provenance for the objective. Almost always the user's instruction (P05-AC-026). */
  objectiveProvenance: Provenance;
  now: string;
  mission?: MissionSnapshot;
  /** Workspace paths worth referencing. Referenced by path and hash; content is never copied. */
  workspacePaths?: Array<{ path: string; role?: string }>;
  workingDir?: string;
  constraints?: Constraint[];
  revision?: number;
}

/** Read git state, or report that there is none. Never invents a commit. */
export function readGitRef(workingDir: string, now: string): GitRef | null {
  const run = (args: string[]): string | null => {
    try {
      return execFileSync('git', args, { cwd: workingDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      return null;
    }
  };

  const commit = run(['rev-parse', 'HEAD']);
  // No commit means not a repository, or an unborn branch. Both are "no git", not "git with no hash".
  if (commit === null || commit.length === 0) return null;

  const branch = run(['rev-parse', '--abbrev-ref', 'HEAD']);
  const worktree = run(['rev-parse', '--show-toplevel']);
  const status = run(['status', '--porcelain']);

  return {
    commit,
    ...(branch !== null && branch.length > 0 ? { branch } : {}),
    ...(worktree !== null && worktree.length > 0 ? { worktree } : {}),
    // `status` returning null means git failed after we already had a commit — treat dirty as
    // unknown rather than clean. "Probably clean" is exactly the assumption that loses work.
    ...(status !== null ? { dirty: status.length > 0 } : {}),
    provenance: {
      authority: 'observed_workspace',
      source: 'git',
      at: now,
      basis: 'git rev-parse / git status --porcelain',
    },
  };
}

/** Hash a workspace file, or report nothing when it cannot be read. */
export function hashWorkspaceFile(workingDir: string, relativePath: string): string | undefined {
  try {
    const absolute = join(workingDir, relativePath);
    if (!existsSync(absolute)) return undefined;
    return `sha256:${createHash('sha256').update(readFileSync(absolute)).digest('hex')}`;
  } catch {
    return undefined;
  }
}

/** Convert mission tasks to state task refs, preserving ids and dependencies. */
export function tasksFromMission(snapshot: MissionSnapshot | undefined, now: string): TaskRef[] {
  if (snapshot === undefined) return [];
  const provenance: Provenance = {
    authority: 'system_authority',
    source: 'MissionEngine',
    at: now,
    basis: 'mission snapshot',
  };
  return snapshot.tasks.map((task) => ({
    id: task.id,
    title: task.title ?? task.id,
    state: task.state,
    dependsOn: task.dependencies ?? [],
    provenance,
  }));
}

export interface AssembledState {
  state: EngineeringState;
  /** What could not be established, in words a reporting step can print without guessing. */
  gaps: string[];
}

/** Assemble, reporting gaps rather than filling them. */
export function assembleEngineeringState(options: AssembleOptions): AssembledState {
  const workingDir = options.workingDir ?? process.cwd();
  const gaps: string[] = [];

  const git = readGitRef(workingDir, options.now);
  if (git === null) gaps.push('workspace is not a git repository (or has no commits); no git reference recorded');

  const workspace: WorkspaceRef[] = [];
  for (const entry of options.workspacePaths ?? []) {
    const contentHash = hashWorkspaceFile(workingDir, entry.path);
    if (contentHash === undefined) gaps.push(`workspace path '${entry.path}' could not be read; recorded without a hash`);
    workspace.push({
      path: entry.path,
      ...(entry.role !== undefined ? { role: entry.role } : {}),
      ...(contentHash !== undefined ? { contentHash } : {}),
      provenance: {
        authority: 'observed_workspace',
        at: options.now,
        basis: contentHash !== undefined ? 'file read and hashed' : 'path recorded, content unreadable',
      },
    });
  }

  const tasks = tasksFromMission(options.mission, options.now);
  if (options.mission === undefined) gaps.push('no mission snapshot supplied; task state is empty rather than assumed');

  const state = buildEngineeringState({
    missionId: options.missionId,
    objective: { text: options.objective, provenance: options.objectiveProvenance },
    now: options.now,
    revision: options.revision ?? 0,
    tasks,
    workspace,
    git,
    constraints: options.constraints ?? [],
  });

  return { state, gaps };
}
