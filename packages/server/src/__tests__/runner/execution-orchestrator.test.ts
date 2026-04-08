import { executeAndTrack, type ExecutionDeps } from '../../runner/execution-orchestrator';
import type { JobDefinition } from '@job-scheduler/core';
import { DEFAULT_ERROR_POLICY } from '@job-scheduler/core';

const JOB: JobDefinition = {
  id: 'job-1',
  name: 'Test Job',
  pluginName: 'test-plugin',
  parameters: {},
  errorPolicy: DEFAULT_ERROR_POLICY,
  enabled: true,
  saveResults: true,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

function makeDeps(overrides?: Partial<ExecutionDeps>): ExecutionDeps {
  return {
    jobRepo: {
      updateExecution: jest.fn(),
      getExecution: jest.fn().mockReturnValue({ id: 'exec-1', status: 'completed' }),
    } as unknown as ExecutionDeps['jobRepo'],
    jobRunner: {
      executeJob: jest.fn().mockResolvedValue({ data: { rows: [] }, metadata: { sizeBytes: 0 } }),
      cancelJob: jest.fn(),
      busyCount: 0,
      idleCount: 5,
      queueDepth: 0,
      poolSize: 5,
    } as unknown as ExecutionDeps['jobRunner'],
    socketManager: {
      emitJobStatusChange: jest.fn(),
      emitWorkerPoolUpdate: jest.fn(),
    } as unknown as ExecutionDeps['socketManager'],
    jobResultsRepo: {
      saveResults: jest.fn(),
    } as unknown as ExecutionDeps['jobResultsRepo'],
    notificationService: {
      notify: jest.fn().mockResolvedValue(undefined),
    } as unknown as ExecutionDeps['notificationService'],
    dataDestinationService: {
      testWrite: jest.fn().mockResolvedValue({ success: true }),
      writeResults: jest.fn().mockResolvedValue({ rowsWritten: 0 }),
    } as unknown as ExecutionDeps['dataDestinationService'],
    ...overrides,
  };
}

describe('executeAndTrack', () => {
  it('sets execution to running then completed on success', async () => {
    const deps = makeDeps();
    await executeAndTrack(JOB, 'exec-1', deps);

    // First call: set to running
    expect(deps.jobRepo.updateExecution).toHaveBeenCalledWith('exec-1', expect.objectContaining({ status: 'running' }));
    // Second call: set to completed
    expect(deps.jobRepo.updateExecution).toHaveBeenCalledWith('exec-1', expect.objectContaining({ status: 'completed', progress: 100 }));

    // Socket events: pending→running, running→completed
    expect(deps.socketManager.emitJobStatusChange).toHaveBeenCalledTimes(2);
    expect(deps.socketManager.emitJobStatusChange).toHaveBeenCalledWith(expect.objectContaining({ newStatus: 'running' }));
    expect(deps.socketManager.emitJobStatusChange).toHaveBeenCalledWith(expect.objectContaining({ newStatus: 'completed' }));
  });

  it('sets execution to failed on error', async () => {
    const deps = makeDeps({
      jobRunner: {
        executeJob: jest.fn().mockRejectedValue(new Error('Plugin crashed')),
        cancelJob: jest.fn(),
        busyCount: 0, idleCount: 5, queueDepth: 0, poolSize: 5,
      } as unknown as ExecutionDeps['jobRunner'],
    });

    // Update getExecution to return failed status
    (deps.jobRepo.getExecution as jest.Mock).mockReturnValue({ id: 'exec-1', status: 'failed', error: 'Plugin crashed' });

    await executeAndTrack(JOB, 'exec-1', deps);

    expect(deps.jobRepo.updateExecution).toHaveBeenCalledWith('exec-1', expect.objectContaining({
      status: 'failed',
      error: 'Plugin crashed',
    }));
    expect(deps.socketManager.emitJobStatusChange).toHaveBeenCalledWith(expect.objectContaining({ newStatus: 'failed' }));
  });

  it('times out with timeoutMs option', async () => {
    const deps = makeDeps({
      jobRunner: {
        executeJob: jest.fn().mockImplementation(() => new Promise((resolve) => setTimeout(resolve, 5000))),
        cancelJob: jest.fn(),
        busyCount: 0, idleCount: 5, queueDepth: 0, poolSize: 5,
      } as unknown as ExecutionDeps['jobRunner'],
    });

    (deps.jobRepo.getExecution as jest.Mock).mockReturnValue({ id: 'exec-1', status: 'failed' });

    await executeAndTrack(JOB, 'exec-1', deps, { timeoutMs: 50 });

    expect(deps.jobRunner.cancelJob).toHaveBeenCalledWith('exec-1');
    expect(deps.jobRepo.updateExecution).toHaveBeenCalledWith('exec-1', expect.objectContaining({
      status: 'failed',
      error: expect.stringContaining('timed out'),
    }));
  }, 10000);

  it('saves results when saveResults is true', async () => {
    const result = { data: { rows: [{ a: 1 }] }, metadata: { sizeBytes: 100 } };
    const deps = makeDeps({
      jobRunner: {
        executeJob: jest.fn().mockResolvedValue(result),
        cancelJob: jest.fn(),
        busyCount: 0, idleCount: 5, queueDepth: 0, poolSize: 5,
      } as unknown as ExecutionDeps['jobRunner'],
    });

    await executeAndTrack(JOB, 'exec-1', deps);

    expect(deps.jobResultsRepo.saveResults).toHaveBeenCalledWith('exec-1', 'job-1', 'Test Job', 'test-plugin', result);
  });

  it('sends notification on success', async () => {
    const deps = makeDeps();
    await executeAndTrack(JOB, 'exec-1', deps);

    expect(deps.notificationService!.notify).toHaveBeenCalledWith(JOB, expect.anything(), 'success');
  });

  it('sends notification on failure', async () => {
    const deps = makeDeps({
      jobRunner: {
        executeJob: jest.fn().mockRejectedValue(new Error('fail')),
        cancelJob: jest.fn(),
        busyCount: 0, idleCount: 5, queueDepth: 0, poolSize: 5,
      } as unknown as ExecutionDeps['jobRunner'],
    });
    (deps.jobRepo.getExecution as jest.Mock).mockReturnValue({ id: 'exec-1', status: 'failed' });

    await executeAndTrack(JOB, 'exec-1', deps);

    expect(deps.notificationService!.notify).toHaveBeenCalledWith(JOB, expect.anything(), 'failure');
  });
});
