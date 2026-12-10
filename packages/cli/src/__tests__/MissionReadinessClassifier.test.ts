import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MissionEngine } from '../core/mission/MissionEngine.js';
import { MissionReadinessClassifier } from '../core/runtime/MissionReadinessClassifier.js';

/**
 * EAM-P02 CP-03/CP-04 — an operator must be able to tell these situations apart.
 *
 * The defect this prevents: "no tasks" and "all tasks done" both looked like a
 * quiet mission, and both were reported as terminal. An empty task graph must never
 * read as success.
 */
describe('MissionReadinessClassifier', () => {
  let root: string;
  let missions: MissionEngine;
  let classifier: MissionReadinessClassifier;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'eamilos-readiness-'));
    missions = new MissionEngine();
    classifier = new MissionReadinessClassifier(missions);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const mission = (goal = 'do the thing') =>
    missions.createMission({ goal, workingDir: join(root, 'ws') });

  it('classifies a goal-only mission as awaiting planning, not complete', () => {
    const m = missions.createMission({ goal: 'write a hello world function', workingDir: join(root, 'ws') });
    const report = classifier.classify(m.id);
    expect(report.readiness).toBe('AWAITING_PLANNING');
    expect(report.complete).toBe(false);
    expect(report.reason).toMatch(/not been planned|no tasks/i);
    expect(report.action).toBeTruthy();
  });

  it('classifies a single executable task as a direct mission', () => {
    const m = mission();
    missions.addTask(m.id, { title: 't', description: 'd', acceptanceCriteria: ['file_exists:x.txt'] });
    missions.start(m.id);
    expect(classifier.classify(m.id).readiness).toBe('DIRECT_SINGLE_TASK');
  });

  it('classifies multiple ready tasks as executable', () => {
    const m = mission();
    missions.addTask(m.id, { title: 'a', description: 'd' });
    missions.addTask(m.id, { title: 'b', description: 'd' });
    missions.start(m.id);
    expect(classifier.classify(m.id).readiness).toBe('EXECUTABLE');
  });

  it('distinguishes blocked resources from executable work', () => {
    const m = mission();
    missions.addTask(m.id, { title: 'a', description: 'd' });
    missions.start(m.id);
    const report = classifier.classify(m.id, { hasEligibleHarness: false });
    expect(report.readiness).toBe('BLOCKED_RESOURCES');
    expect(report.action).toMatch(/harness/i);
  });

  it('distinguishes an approval gate', () => {
    const m = mission();
    missions.addTask(m.id, { title: 'a', description: 'd' });
    missions.start(m.id);
    expect(classifier.classify(m.id, { awaitingApproval: true }).readiness).toBe('AWAITING_APPROVAL');
  });

  it('reports verified completion only for a real verdict', () => {
    const m = missions.createMission({
      goal: 'g',
      workingDir: join(root, 'ws'),
      requirements: { completionCriteria: [{ id: 'c1', description: 'done', required: true, evidenceTypes: ['validation'] }] },
    });
    missions.addTask(m.id, { title: 'a', description: 'd' });
    missions.start(m.id);
    // No evidence yet: the task is not complete, so this is not ALL_TASKS_VERIFIED.
    expect(classifier.classify(m.id).readiness).not.toBe('ALL_TASKS_VERIFIED');
    expect(classifier.classify(m.id).complete).toBe(false);
  });

  it('reports an invalid mission definition', () => {
    const m = mission();
    // A goal of whitespace is a definition that cannot be executed. Build it directly
    // rather than mutating a returned snapshot: load() re-reads from the store, so a
    // mutation on a detached object would not be the thing being classified.
    const corrupt = missions.createMission({ goal: '   ', workingDir: join(root, 'ws2') });
    const report = classifier.classify(corrupt.id);
    expect(report.readiness).toBe('INVALID');
    expect(report.complete).toBe(false);
    expect(report.reason).toMatch(/goal/i);
    void m;
  });

  it('never reports complete for an empty graph', () => {
    const m = mission();
    const report = classifier.classify(m.id);
    expect(report.complete).toBe(false);
    expect(report.counts.tasks).toBe(0);
  });

  it('always supplies a reason', () => {
    const m = mission();
    missions.addTask(m.id, { title: 'a', description: 'd' });
    missions.start(m.id);
    for (const options of [{}, { hasEligibleHarness: false }, { awaitingApproval: true }]) {
      expect(classifier.classify(m.id, options).reason.length).toBeGreaterThan(0);
    }
  });
});
