import { EventEmitter } from 'events';
import type {
  WorkflowDefinition,
  WorkflowStep,
  JobStatus,
  PluginResult,
  WorkflowExecution,
} from '@job-scheduler/core';
import { toExecutionLayers } from './dag';
import type { JobRunner } from '../runner/job-runner';
import type { JobRepository } from '../repositories/job-repository';
import type { WorkflowRepository } from '../repositories/workflow-repository';
import type { ExecutionDataRepository } from '../repositories/execution-data-repository';
import type { JobResultsRepository } from '../repositories/job-results-repository';

/**
 * Executes a workflow by walking the DAG layer by layer.
 * Steps in the same layer run concurrently.
 * Data flows from step outputs to dependent step inputs via ExecutionDataRepository.
 */
export class WorkflowExecutor extends EventEmitter {
  constructor(
    private jobRunner: JobRunner,
    private jobRepo: JobRepository,
    private workflowRepo: WorkflowRepository,
    private dataRepo: ExecutionDataRepository,
    private jobResultsRepo?: JobResultsRepository,
  ) {
    super();
  }

  async execute(workflow: WorkflowDefinition, workflowExecution: WorkflowExecution): Promise<void> {
    const layers = toExecutionLayers(workflow.steps);
    const stepResults = new Map<string, PluginResult>();
    const stepStatuses: Record<string, JobStatus> = {};

    const workflowStartTime = new Date().toISOString();

    // Mark workflow as running
    this.workflowRepo.updateExecution(workflowExecution.id, {
      status: 'running',
      startTime: workflowStartTime,
    });

    console.log(JSON.stringify({
      event: 'workflow_start',
      workflowExecutionId: workflowExecution.id,
      workflowId: workflow.id,
      workflowName: workflow.name,
      timestamp: workflowStartTime,
    }));

    let hasFailure = false;

    for (const layer of layers) {
      // Run all steps in this layer concurrently; collect statuses after Promise.all
      const layerStatuses: Record<string, JobStatus> = {};

      const layerPromises = layer.stepIds.map(async (stepId) => {
        const step = workflow.steps.find((s) => s.id === stepId)!;

        // Check if we should skip due to previous failure
        if (hasFailure && step.errorPolicy.onFailure === 'stop_workflow') {
          layerStatuses[stepId] = 'failed';
          return;
        }

        try {
          const result = await this.executeStep(
            step,
            workflowExecution.id,
            stepResults,
          );
          stepResults.set(stepId, result);
          layerStatuses[stepId] = 'completed';
        } catch (err) {
          layerStatuses[stepId] = 'failed';
          hasFailure = true;

          this.emit('step:failed', workflowExecution.id, stepId, err);
        }
      });

      await Promise.all(layerPromises);

      // Write all step statuses for this layer once, after concurrent execution completes
      Object.assign(stepStatuses, layerStatuses);
      this.updateStepStatuses(workflowExecution.id, stepStatuses);

      // If any step in this layer failed with stop_workflow, halt
      const stoppedSteps = layer.stepIds.filter((id) => {
        const step = workflow.steps.find((s) => s.id === id)!;
        return layerStatuses[id] === 'failed' && step.errorPolicy.onFailure === 'stop_workflow';
      });

      if (stoppedSteps.length > 0) break;
    }

    // Determine final workflow status
    const allStatuses = Object.values(stepStatuses);
    const finalStatus = allStatuses.every((s) => s === 'completed')
      ? 'completed'
      : allStatuses.some((s) => s === 'completed')
        ? 'partially_failed'
        : 'failed';

    const endTime = new Date().toISOString();
    const startTime = workflowExecution.startTime ?? workflowStartTime;
    const durationMs = new Date(endTime).getTime() - new Date(startTime).getTime();

    this.workflowRepo.updateExecution(workflowExecution.id, {
      status: finalStatus,
      stepStatuses,
      endTime,
      durationMs,
    });

    console.log(JSON.stringify({
      event: 'workflow_complete',
      workflowExecutionId: workflowExecution.id,
      workflowId: workflow.id,
      status: finalStatus,
      durationMs,
      timestamp: endTime,
    }));

    this.emit('workflow:completed', workflowExecution.id, finalStatus);
  }

  private async executeStep(
    step: WorkflowStep,
    workflowExecutionId: string,
    previousResults: Map<string, PluginResult>,
  ): Promise<PluginResult> {
    // Resolve input from dependencies
    let input: PluginResult | undefined;
    if (step.inputMapping?.fromStepId) {
      input = previousResults.get(step.inputMapping.fromStepId);
      if (!input) {
        // Try to load from data repository
        input = this.dataRepo.getResult(workflowExecutionId, step.inputMapping.fromStepId) ?? undefined;
      }
    } else if (step.dependsOn.length === 1) {
      // Auto-wire: single dependency → use its output as input
      input = previousResults.get(step.dependsOn[0]);
    }

    // Apply field-level input mapping if specified
    if (step.inputMapping?.mappings && Object.keys(step.inputMapping.mappings).length > 0 && input?.data) {
      const mapped: Record<string, unknown> = {};
      for (const [fromKey, toKey] of Object.entries(step.inputMapping.mappings)) {
        mapped[toKey] = input.data[fromKey];
      }
      input = { ...input, data: mapped };
    }

    // Create job execution record
    const execution = this.jobRepo.createExecution(
      step.id, // Using step ID as a pseudo job-id for workflow steps
      workflowExecutionId,
    );

    // Update execution to running
    this.jobRepo.updateExecution(execution.id, {
      status: 'running',
      startTime: new Date().toISOString(),
    });

    // Execute with retry
    let lastError: Error | undefined;
    const maxAttempts = step.errorPolicy.retryCount + 1;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const stepStartTime = Date.now();

      console.log(JSON.stringify({
        event: 'step_start',
        workflowExecutionId,
        stepId: step.id,
        pluginName: step.pluginName,
        attempt,
        timestamp: new Date().toISOString(),
      }));

      try {
        const timeoutMs = step.errorPolicy.timeoutMs;
        let result: PluginResult;

        if (timeoutMs && timeoutMs > 0) {
          result = await Promise.race([
            this.jobRunner.executeJob(execution.id, step.pluginName, step.parameters, input),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`Step "${step.id}" timed out after ${timeoutMs}ms`)), timeoutMs),
            ),
          ]);
        } else {
          result = await this.jobRunner.executeJob(execution.id, step.pluginName, step.parameters, input);
        }

        const durationMs = Date.now() - stepStartTime;

        // Save result for downstream steps
        this.dataRepo.saveResult(workflowExecutionId, step.id, result);

        // Save to job_results table if available
        if (this.jobResultsRepo && result?.data) {
          try {
            this.jobResultsRepo.saveResults(
              execution.id,
              step.id,
              `${step.pluginName} (${step.id})`,
              step.pluginName,
              result,
            );
          } catch (e) {
            console.warn(`Failed to save step results to job_results:`, e);
          }
        }

        // Update execution record
        const endTime = new Date().toISOString();
        this.jobRepo.updateExecution(execution.id, {
          status: 'completed',
          progress: 100,
          endTime,
          durationMs: new Date(endTime).getTime() - new Date(execution.createdAt).getTime(),
          result,
        });

        console.log(JSON.stringify({
          event: 'step_complete',
          workflowExecutionId,
          stepId: step.id,
          durationMs,
          timestamp: endTime,
        }));

        return result;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));

        console.log(JSON.stringify({
          event: 'step_failed',
          workflowExecutionId,
          stepId: step.id,
          error: lastError.message,
          attempt,
          timestamp: new Date().toISOString(),
        }));

        if (attempt < maxAttempts - 1) {
          // Wait before retry
          await new Promise((resolve) => setTimeout(resolve, step.errorPolicy.retryDelayMs));
        }
      }
    }

    // All retries exhausted
    this.jobRepo.updateExecution(execution.id, {
      status: 'failed',
      endTime: new Date().toISOString(),
      error: lastError?.message,
    });

    throw lastError!;
  }

  private updateStepStatuses(workflowExecutionId: string, statuses: Record<string, JobStatus>): void {
    this.workflowRepo.updateExecution(workflowExecutionId, { stepStatuses: statuses });
  }
}
