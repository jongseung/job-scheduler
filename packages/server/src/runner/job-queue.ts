import type { PluginResult } from '@job-scheduler/core';

export interface QueuedJob {
  executionId: string;
  jobId: string;
  pluginName: string;
  params: Record<string, unknown>;
  input?: PluginResult;
  resolve: (result: PluginResult) => void;
  reject: (error: Error) => void;
}

/**
 * FIFO job queue with configurable max depth and backpressure.
 */
export class JobQueue {
  private queue: QueuedJob[] = [];

  constructor(private maxDepth: number = 100) {}

  enqueue(job: QueuedJob): boolean {
    if (this.queue.length >= this.maxDepth) {
      return false; // Backpressure: queue full
    }
    this.queue.push(job);
    return true;
  }

  dequeue(): QueuedJob | undefined {
    return this.queue.shift();
  }

  peek(): QueuedJob | undefined {
    return this.queue[0];
  }

  get depth(): number {
    return this.queue.length;
  }

  get isFull(): boolean {
    return this.queue.length >= this.maxDepth;
  }

  clear(): void {
    // Reject all pending jobs
    for (const job of this.queue) {
      job.reject(new Error('Job queue cleared (server shutting down)'));
    }
    this.queue = [];
  }
}
