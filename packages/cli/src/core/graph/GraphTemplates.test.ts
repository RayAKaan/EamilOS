import { describe, expect, it } from 'vitest';
import { validateGraph } from './GraphValidator.js';
import { instantiateGraphTemplate, listGraphTemplates } from './GraphTemplates.js';

describe('authored workflow templates', () => {
  it('lists and creates valid independent agent-work graphs', () => {
    expect(listGraphTemplates().map((template) => template.id)).toEqual(['agent-work', 'conditional-route']);
    const first = instantiateGraphTemplate('agent-work', { now: '2026-12-10T00:00:00.000Z' });
    const second = instantiateGraphTemplate('agent-work', { now: '2026-12-10T00:00:00.000Z' });
    expect(validateGraph(first).valid).toBe(true);
    expect(first.id).not.toBe(second.id);
    expect(first.nodes.map((node) => node.id)).not.toEqual(second.nodes.map((node) => node.id));
  });

  it('creates a valid conditional workflow and refuses unknown template ids', () => {
    const graph = instantiateGraphTemplate('conditional-route');
    expect(validateGraph(graph).diagnostics).toEqual([]);
    expect(() => instantiateGraphTemplate('../unknown')).toThrow(/unknown graph template/);
  });
});
