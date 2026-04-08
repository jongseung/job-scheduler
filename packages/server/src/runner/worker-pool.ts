import { fork, type ChildProcess } from 'child_process';
import path from 'path';
import { EventEmitter } from 'events';
import type { WorkerMessage, WorkerResponse, PluginResult, AppConfig } from '@job-scheduler/core';
import { JobQueue, type QueuedJob } from './job-queue';

interface Worker {
  process: ChildProcess;
  busy: boolean;
  jobCount: number;
  currentExecutionId?: string;
}

/**
 * Long-lived Node.js worker pool for TypeScript plugins.
 * Workers stay alive between jobs and are recycled after N executions.
 */
export class WorkerPool extends EventEmitter {
  private workers: Worker[] = [];
  private queue: JobQueue;
  private workerScript: string;
  private shuttingDown = false;

  constructor(private config: Pick<AppConfig, 'workerPoolSize' | 'workerRecycleAfter' | 'workerMemoryLimitMB' | 'jobQueueMaxDepth'>) {
    super();
    this.queue = new JobQueue(config.jobQueueMaxDepth);
    this.workerScript = path.join(__dirname, 'worker.js');
  }

  async start(): Promise<void> {
    for (let i = 0; i < this.config.workerPoolSize; i++) {
      this.spawnWorker();
    }
  }

  private spawnWorker(): Worker {
    const proc = fork(this.workerScript, [], {
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    });

    const worker: Worker = {
      process: proc,
      busy: false,
      jobCount: 0,
    };

    proc.on('message', (msg: WorkerResponse) => {
      this.handleWorkerMessage(worker, msg);
    });

    proc.on('exit', (code) => {
      if (this.shuttingDown) return;

      // Worker crashed — mark current job as failed
      if (worker.currentExecutionId) {
        this.emit('job:error', worker.currentExecutionId, `Worker process exited with code ${code}`);
      }

      // Remove dead worker and spawn replacement
      const idx = this.workers.indexOf(worker);
      if (idx !== -1) this.workers.splice(idx, 1);

      if (!this.shuttingDown) {
        this.spawnWorker(); // spawnWorker() already pushes to this.workers
        this.dispatchNext();
      }
    });

    proc.on('error', (err) => {
      console.error('Worker process error:', err);
    });

    this.workers.push(worker);
    return worker;
  }

  private handleWorkerMessage(worker: Worker, msg: WorkerResponse): void {
    switch (msg.type) {
      case 'progress':
        this.emit('job:progress', msg.executionId, msg.percent, msg.message);
        break;
      case 'log':
        this.emit('job:log', msg.executionId, msg.level, msg.message, msg.data);
        break;
      case 'completed':
        this.emit('job:completed', msg.executionId, msg.result);
        this.releaseWorker(worker);
        break;
      case 'error':
        this.emit('job:error', msg.executionId, msg.error, msg.stack);
        this.releaseWorker(worker);
        break;
      case 'ready':
      case 'pong':
        break;
    }
  }

  private releaseWorker(worker: Worker): void {
    worker.busy = false;
    worker.currentExecutionId = undefined;
    worker.jobCount++;

    // Recycle worker if it has exceeded the execution limit
    if (worker.jobCount >= this.config.workerRecycleAfter) {
      this.recycleWorker(worker);
    } else {
      this.dispatchNext();
    }
  }

  private recycleWorker(worker: Worker): void {
    const idx = this.workers.indexOf(worker);
    if (idx !== -1) this.workers.splice(idx, 1);

    // Graceful shutdown of old worker
    const msg: WorkerMessage = { type: 'shutdown' };
    worker.process.send(msg);
    setTimeout(() => {
      if (!worker.process.killed) worker.process.kill();
    }, 5000);

    // Spawn replacement
    if (!this.shuttingDown) {
      const replacement = this.spawnWorker();
      this.workers.push(replacement);
      this.dispatchNext();
    }
  }

  /**
   * Submit a job for execution by a Node.js worker.
   * Returns a promise that resolves with the plugin result.
   */
  submitJob(executionId: string, pluginName: string, params: Record<string, unknown>, input?: PluginResult): Promise<PluginResult> {
    return new Promise<PluginResult>((resolve, reject) => {
      const job: QueuedJob = { executionId, jobId: '', pluginName, params, input, resolve, reject };

      if (!this.queue.enqueue(job)) {
        reject(new Error('Job queue is full (backpressure)'));
        return;
      }

      this.dispatchNext();
    });
  }

  private dispatchNext(): void {
    if (this.shuttingDown) return;

    const idleWorker = this.workers.find((w) => !w.busy);
    if (!idleWorker) return;

    const job = this.queue.dequeue();
    if (!job) return;

    idleWorker.busy = true;
    idleWorker.currentExecutionId = job.executionId;

    const msg: WorkerMessage = {
      type: 'execute',
      executionId: job.executionId,
      pluginName: job.pluginName,
      params: job.params,
      input: job.input,
    };

    idleWorker.process.send(msg);

    // Listen for this specific job's completion
    const onCompleted = (execId: string, result: PluginResult) => {
      if (execId === job.executionId) {
        this.off('job:completed', onCompleted);
        this.off('job:error', onError);
        job.resolve(result);
      }
    };
    const onError = (execId: string, error: string) => {
      if (execId === job.executionId) {
        this.off('job:completed', onCompleted);
        this.off('job:error', onError);
        job.reject(new Error(error));
      }
    };
    this.on('job:completed', onCompleted);
    this.on('job:error', onError);
  }

  /**
   * Send a cancel signal to the worker currently running the given execution.
   */
  cancelJob(executionId: string): void {
    const worker = this.workers.find((w) => w.currentExecutionId === executionId);
    if (worker) {
      const msg: WorkerMessage = { type: 'cancel', executionId };
      try {
        worker.process.send(msg);
      } catch {
        // Worker may be dead
      }
    }
  }

  async shutdown(timeoutMs: number = 30000): Promise<void> {
    this.shuttingDown = true;
    this.queue.clear();

    // Send shutdown to all workers via IPC (not SIGTERM — Windows compatibility)
    const shutdownMsg: WorkerMessage = { type: 'shutdown' };
    for (const worker of this.workers) {
      try {
        worker.process.send(shutdownMsg);
      } catch {
        // Worker may already be dead
      }
    }

    // Wait for graceful exit or force kill after timeout
    await Promise.all(
      this.workers.map(
        (worker) =>
          new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              if (!worker.process.killed) worker.process.kill();
              resolve();
            }, timeoutMs);

            worker.process.on('exit', () => {
              clearTimeout(timer);
              resolve();
            });
          }),
      ),
    );

    this.workers = [];
  }

  // ─── Status ──────────────────────────────────────────────────────────────

  get size(): number {
    return this.workers.length;
  }

  get busyCount(): number {
    return this.workers.filter((w) => w.busy).length;
  }

  get idleCount(): number {
    return this.workers.filter((w) => !w.busy).length;
  }

  get queueDepth(): number {
    return this.queue.depth;
  }

  get isQueueFull(): boolean {
    return this.queue.isFull;
  }
}
