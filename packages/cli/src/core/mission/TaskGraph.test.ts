import { describe, expect, it } from 'vitest';
import { TaskGraph } from './TaskGraph.js';

describe('TaskGraph all_settled dependency policy', () => {
  it('makes a join ready after failed dependencies settle without changing default failure behavior', () => {
    const graph = new TaskGraph();
    const first = graph.add({ id: 'first', missionId: 'm', title: 'First', description: 'first' });
    const second = graph.add({ id: 'second', missionId: 'm', title: 'Second', description: 'second' });
    const settledJoin = graph.add({
      id: 'settled-join', missionId: 'm', title: 'Settled join', description: 'join',
      dependencies: [first.id, second.id], dependencyPolicy: 'all_settled',
    });
    const strictJoin = graph.add({
      id: 'strict-join', missionId: 'm', title: 'Strict join', description: 'join', dependencies: [first.id],
    });

    graph.transition(first.id, 'CLAIMED');
    graph.transition(first.id, 'RUNNING');
    graph.transition(first.id, 'FAILED');
    expect(graph.ready().map((task) => task.id)).not.toContain(settledJoin.id);
    graph.transition(second.id, 'CLAIMED'); graph.transition(second.id, 'RUNNING');
    graph.transition(second.id, 'VALIDATING'); graph.transition(second.id, 'COMPLETED');

    expect(graph.ready().map((task) => task.id)).toContain(settledJoin.id);
    expect(graph.ready().map((task) => task.id)).not.toContain(strictJoin.id);
    expect(graph.hasFailedDependency(settledJoin)).toBe(false);
    expect(graph.hasFailedDependency(strictJoin)).toBe(true);
  });
});
