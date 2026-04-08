import { toExecutionLayers, validateDag } from '../../workflow/dag';
import type { WorkflowStep } from '@job-scheduler/core';

function makeStep(id: string, dependsOn: string[] = []): WorkflowStep {
  return {
    id,
    pluginName: 'test-plugin',
    parameters: {},
    dependsOn,
    errorPolicy: { retryCount: 0, retryDelayMs: 0, onFailure: 'stop_workflow' },
  };
}

describe('toExecutionLayers', () => {
  it('single step produces one layer', () => {
    const layers = toExecutionLayers([makeStep('a')]);
    expect(layers).toHaveLength(1);
    expect(layers[0].stepIds).toEqual(['a']);
  });

  it('linear DAG A→B→C produces three sequential layers', () => {
    const steps = [makeStep('a'), makeStep('b', ['a']), makeStep('c', ['b'])];
    const layers = toExecutionLayers(steps);
    expect(layers).toHaveLength(3);
    expect(layers[0].stepIds).toEqual(['a']);
    expect(layers[1].stepIds).toEqual(['b']);
    expect(layers[2].stepIds).toEqual(['c']);
  });

  it('parallel DAG: A and B with no dependencies land in same layer', () => {
    const steps = [makeStep('a'), makeStep('b')];
    const layers = toExecutionLayers(steps);
    expect(layers).toHaveLength(1);
    expect(layers[0].stepIds).toContain('a');
    expect(layers[0].stepIds).toContain('b');
  });

  it('diamond DAG: A→B, A→C, B→D, C→D produces correct layers', () => {
    const steps = [
      makeStep('a'),
      makeStep('b', ['a']),
      makeStep('c', ['a']),
      makeStep('d', ['b', 'c']),
    ];
    const layers = toExecutionLayers(steps);
    expect(layers).toHaveLength(3);
    expect(layers[0].stepIds).toEqual(['a']);
    expect(layers[1].stepIds).toContain('b');
    expect(layers[1].stepIds).toContain('c');
    expect(layers[2].stepIds).toEqual(['d']);
  });

  it('throws on cycle', () => {
    const steps = [makeStep('a', ['b']), makeStep('b', ['a'])];
    expect(() => toExecutionLayers(steps)).toThrow(/cycle/i);
  });
});

describe('validateDag', () => {
  it('returns no errors for valid linear DAG', () => {
    const steps = [makeStep('a'), makeStep('b', ['a'])];
    expect(validateDag(steps)).toHaveLength(0);
  });

  it('returns error for empty workflow', () => {
    const errors = validateDag([]);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toMatch(/no steps/i);
  });

  it('detects self-dependency', () => {
    const errors = validateDag([makeStep('a', ['a'])]);
    expect(errors.some((e) => e.includes('itself'))).toBe(true);
  });

  it('detects missing dependency', () => {
    const errors = validateDag([makeStep('a', ['nonexistent'])]);
    expect(errors.some((e) => e.includes('unknown step'))).toBe(true);
  });

  it('detects cycle', () => {
    const steps = [makeStep('a', ['b']), makeStep('b', ['a'])];
    const errors = validateDag(steps);
    expect(errors.some((e) => e.toLowerCase().includes('cycle'))).toBe(true);
  });

  it('returns no errors for diamond DAG', () => {
    const steps = [
      makeStep('a'),
      makeStep('b', ['a']),
      makeStep('c', ['a']),
      makeStep('d', ['b', 'c']),
    ];
    expect(validateDag(steps)).toHaveLength(0);
  });
});
