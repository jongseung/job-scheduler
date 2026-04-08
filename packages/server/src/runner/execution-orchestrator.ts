import type { JobDefinition, PluginResult } from '@job-scheduler/core';
import type { JobRepository } from '../repositories/job-repository';
import type { JobResultsRepository } from '../repositories/job-results-repository';
import type { SocketManager } from '../realtime/socket-manager';
import type { NotificationService } from '../notifications/notification-service';
import type { DataDestinationService } from '../services/data-destination-service';
import type { JobRunner } from './job-runner';

export interface ExecutionDeps {
  jobRepo: JobRepository;
  jobRunner: JobRunner;
  socketManager: SocketManager;
  jobResultsRepo: JobResultsRepository;
  notificationService?: NotificationService;
  dataDestinationService: DataDestinationService;
}

export interface ExecutionOptions {
  timeoutMs?: number;
}

// Single instance — tracks consecutive data destination failures per job
const destFailCounts = new Map<string, number>();

/**
 * Unified execution pipeline for both manual runs and scheduled triggers.
 * Handles: execute → update → save results → data destination → notifications → socket events.
 */
export async function executeAndTrack(
  job: JobDefinition,
  executionId: string,
  deps: ExecutionDeps,
  options?: ExecutionOptions,
): Promise<void> {
  const { jobRepo, jobRunner, socketManager, jobResultsRepo, notificationService } = deps;
  const startTime = new Date().toISOString();

  jobRepo.updateExecution(executionId, { status: 'running', startTime });

  socketManager.emitJobStatusChange({
    executionId,
    jobId: job.id,
    oldStatus: 'pending',
    newStatus: 'running',
  });
  emitPoolUpdate(deps);

  try {
    const executePromise = jobRunner.executeJob(executionId, job.pluginName, job.parameters);

    const result = options?.timeoutMs && options.timeoutMs > 0
      ? await Promise.race([
          executePromise,
          new Promise<never>((_, reject) =>
            setTimeout(() => {
              jobRunner.cancelJob(executionId);
              reject(new Error(`Job timed out after ${options.timeoutMs}ms`));
            }, options.timeoutMs),
          ),
        ])
      : await executePromise;

    const endTime = new Date().toISOString();
    jobRepo.updateExecution(executionId, {
      status: 'completed',
      progress: 100,
      endTime,
      durationMs: new Date(endTime).getTime() - new Date(startTime).getTime(),
      result,
    });

    if (result?.data && job.saveResults) {
      jobResultsRepo.saveResults(executionId, job.id, job.name, job.pluginName, result);
    }

    if (result?.data && job.dataDestination?.enabled) {
      await handleDataDestination(job, result, deps);
    }

    socketManager.emitJobStatusChange({
      executionId,
      jobId: job.id,
      oldStatus: 'running',
      newStatus: 'completed',
    });
    emitPoolUpdate(deps);

    const completedExec = jobRepo.getExecution(executionId);
    if (completedExec && notificationService) {
      notificationService.notify(job, completedExec, 'success').catch((err) => {
        console.error(`[Notification] Failed to send success notification for "${job.name}":`, err instanceof Error ? err.message : err);
      });
    }
  } catch (err) {
    const endTime = new Date().toISOString();
    const errorMsg = err instanceof Error ? err.message : String(err);

    jobRepo.updateExecution(executionId, {
      status: 'failed',
      endTime,
      durationMs: new Date(endTime).getTime() - new Date(startTime).getTime(),
      error: errorMsg,
    });

    socketManager.emitJobStatusChange({
      executionId,
      jobId: job.id,
      oldStatus: 'running',
      newStatus: 'failed',
    });
    emitPoolUpdate(deps);

    const failedExec = jobRepo.getExecution(executionId);
    if (failedExec && notificationService) {
      notificationService.notify(job, failedExec, 'failure').catch((notifErr) => {
        console.error(`[Notification] Failed to send failure notification for "${job.name}":`, notifErr instanceof Error ? notifErr.message : notifErr);
      });
    }
  }
}

function emitPoolUpdate(deps: ExecutionDeps): void {
  deps.socketManager.emitWorkerPoolUpdate({
    busy: deps.jobRunner.busyCount,
    idle: deps.jobRunner.idleCount,
    queueDepth: deps.jobRunner.queueDepth,
    size: deps.jobRunner.poolSize,
  });
}

async function handleDataDestination(
  job: JobDefinition,
  result: PluginResult,
  deps: ExecutionDeps,
): Promise<void> {
  const { jobRepo, dataDestinationService, notificationService } = deps;
  const dest = job.dataDestination!;

  if (!dest.validated) {
    // First-run validation
    const rows = Array.isArray(result.data?.['rows'])
      ? (result.data!['rows'] as Record<string, unknown>[]).slice(0, 1)
      : [result.data as Record<string, unknown>];

    const testResult = await dataDestinationService.testWrite(dest, rows);
    if (!testResult.success) {
      console.error(`[DataDest] First-run validation failed for "${job.name}": ${testResult.error}`);
      jobRepo.updateJob(job.id, { dataDestination: { ...dest, enabled: false } });
      console.warn(`[DataDest] Auto-disabled for "${job.name}" (first-run validation failed)`);
      return;
    }

    try {
      const destResult = await dataDestinationService.writeResults(dest, result, job.name);
      console.log(`[DataDest] ${destResult.rowsWritten} rows → ${dest.tableName}`);
      jobRepo.updateJob(job.id, { dataDestination: { ...dest, validated: true } });
      destFailCounts.delete(`dest_fail_${job.id}`);
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      console.error(`[DataDest] Write failed for "${job.name}": ${errorMsg}`);
      jobRepo.updateJob(job.id, { dataDestination: { ...dest, enabled: false } });
      console.warn(`[DataDest] Auto-disabled for "${job.name}" (write failed on first-run)`);
    }
    return;
  }

  // Already validated — normal write with failure tracking
  try {
    const destResult = await dataDestinationService.writeResults(dest, result, job.name);
    console.log(`[DataDest] ${destResult.rowsWritten} rows → ${dest.tableName}`);
    destFailCounts.delete(`dest_fail_${job.id}`);
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error(`[DataDest] Failed for "${job.name}": ${errorMsg}`);

    const failKey = `dest_fail_${job.id}`;
    const failCount = (destFailCounts.get(failKey) ?? 0) + 1;
    destFailCounts.set(failKey, failCount);

    if (failCount >= 3) {
      jobRepo.updateJob(job.id, { dataDestination: { ...dest, enabled: false } });
      console.warn(`[DataDest] Auto-disabled for "${job.name}" after ${failCount} consecutive failures`);
      destFailCounts.delete(failKey);

      if (notificationService && job.notification?.chatId) {
        notificationService.notify(
          job,
          { error: `Data Destination auto-disabled: ${errorMsg}` } as Parameters<NotificationService['notify']>[1],
          'failure',
        ).catch((notifErr) => {
          console.error(`[Notification] Failed to send data-dest notification for "${job.name}":`, notifErr instanceof Error ? notifErr.message : notifErr);
        });
      }
    }
  }
}
