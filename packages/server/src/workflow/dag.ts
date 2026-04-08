import type { WorkflowStep } from '@job-scheduler/core';

/**
 * DAG utilities — topological sort, validation, parallel group detection.
 */

export interface ExecutionLayer {
  /** Steps in this layer can run in parallel (no dependencies between them) */
  stepIds: string[];
}

/**
 * Topological sort of workflow steps into execution layers.
 * Steps in the same layer have no dependencies between them and can run concurrently.
 *
 * @throws Error if the graph has a cycle
 */
export function toExecutionLayers(steps: WorkflowStep[]): ExecutionLayer[] {
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();

  // Initialize
  for (const step of steps) {
    inDegree.set(step.id, step.dependsOn.length);
    for (const dep of step.dependsOn) {
      if (!adjacency.has(dep)) adjacency.set(dep, []);
      adjacency.get(dep)!.push(step.id);
    }
  }

  const layers: ExecutionLayer[] = [];
  const remaining = new Set(steps.map((s) => s.id));

  while (remaining.size > 0) {
    // Find all steps with in-degree 0 (no unresolved dependencies)
    const ready = Array.from(remaining).filter((id) => (inDegree.get(id) ?? 0) === 0);

    if (ready.length === 0) {
      throw new Error('Workflow DAG has a cycle — cannot determine execution order');
    }

    layers.push({ stepIds: ready });

    // Remove ready steps and update in-degrees
    for (const id of ready) {
      remaining.delete(id);
      for (const dependent of adjacency.get(id) ?? []) {
        inDegree.set(dependent, (inDegree.get(dependent) ?? 1) - 1);
      }
    }
  }

  return layers;
}

/**
 * Validate a workflow DAG for common issues.
 */
export function validateDag(steps: WorkflowStep[]): string[] {
  const errors: string[] = [];
  const stepIds = new Set(steps.map((s) => s.id));

  if (steps.length === 0) {
    errors.push('Workflow has no steps');
    return errors;
  }

  // Check for duplicate IDs
  if (stepIds.size !== steps.length) {
    errors.push('Workflow has duplicate step IDs');
  }

  // Check for missing dependencies
  for (const step of steps) {
    for (const dep of step.dependsOn) {
      if (!stepIds.has(dep)) {
        errors.push(`Step "${step.id}" depends on unknown step "${dep}"`);
      }
    }

    // Check self-dependency
    if (step.dependsOn.includes(step.id)) {
      errors.push(`Step "${step.id}" depends on itself`);
    }
  }

  // Check for cycles via topological sort
  try {
    toExecutionLayers(steps);
  } catch {
    errors.push('Workflow DAG contains a cycle');
  }

  return errors;
}
