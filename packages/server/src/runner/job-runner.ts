import path from 'path';
import { EventEmitter } from 'events';
import type { PluginResult, AppConfig, ExecutionLogEntry } from '@job-scheduler/core';
import type { RegisteredPlugin } from '../plugins/registry';
import { type PluginRegistry } from '../plugins/registry';
import { WorkerPool } from './worker-pool';
import { PythonRunner, type PythonRunnerCallbacks } from './python-runner';

/**
 * Unified job runner that dispatches to the correct runtime
 * (Node.js worker pool or Python process) based on plugin type.
 */
export class JobRunner extends EventEmitter {
  private workerPool: WorkerPool;
  private pythonSdkPath: string;
  private activePythonRunners = new Map<string, PythonRunner>();

  constructor(
    private registry: PluginRegistry,
    config: AppConfig,
  ) {
    super();
    this.workerPool = new WorkerPool(config);
    this.pythonSdkPath = path.join(__dirname, '..', '..', '..', 'python-sdk');

    // Forward worker pool events
    this.workerPool.on('job:progress', (execId: string, percent: number, message?: string) => {
      this.emit('job:progress', execId, percent, message);
    });
    this.workerPool.on('job:log', (execId: string, level: string, message: string, data?: Record<string, unknown>) => {
      this.emit('job:log', execId, level, message, data);
    });
  }

  async start(): Promise<void> {
    await this.workerPool.start();
  }

  async executeJob(
    executionId: string,
    pluginName: string,
    params: Record<string, unknown>,
    input?: PluginResult,
  ): Promise<PluginResult> {
    const plugin = this.registry.get(pluginName);
    if (!plugin) {
      throw new Error(`Plugin "${pluginName}" not found`);
    }

    if (plugin.runtime === 'node') {
      return this.executeNodeJob(executionId, pluginName, params, input);
    } else {
      return this.executePythonJob(executionId, plugin, params, input);
    }
  }

  private async executeNodeJob(
    executionId: string,
    pluginName: string,
    params: Record<string, unknown>,
    input?: PluginResult,
  ): Promise<PluginResult> {
    return this.workerPool.submitJob(executionId, pluginName, params, input);
  }

  private async executePythonJob(
    executionId: string,
    plugin: RegisteredPlugin,
    params: Record<string, unknown>,
    input?: PluginResult,
  ): Promise<PluginResult> {
    const runner = new PythonRunner(
      plugin.entrypoint!,
      plugin.pluginDir!,
      this.pythonSdkPath,
    );

    this.activePythonRunners.set(executionId, runner);

    const callbacks: PythonRunnerCallbacks = {
      onProgress: (percent, message) => {
        this.emit('job:progress', executionId, percent, message);
      },
      onLog: (entry: ExecutionLogEntry) => {
        this.emit('job:log', executionId, entry.level, entry.message, entry.data);
      },
      onCompleted: () => {
        this.activePythonRunners.delete(executionId);
      },
      onError: (error, stack) => {
        this.activePythonRunners.delete(executionId);
        this.emit('job:log', executionId, 'error', error, stack ? { stack } : undefined);
      },
    };

    try {
      return await runner.execute(executionId, params, input ?? null, callbacks);
    } finally {
      this.activePythonRunners.delete(executionId);
    }
  }

  cancelJob(executionId: string): void {
    // Check if it's an active Python runner first
    const pythonRunner = this.activePythonRunners.get(executionId);
    if (pythonRunner) {
      pythonRunner.cancel();
      return;
    }
    // Otherwise cancel via worker pool IPC
    this.workerPool.cancelJob(executionId);
  }

  async shutdown(timeoutMs?: number): Promise<void> {
    // Kill active Python runners
    for (const [, runner] of this.activePythonRunners) {
      runner.kill();
    }
    this.activePythonRunners.clear();

    // Shutdown Node.js worker pool
    await this.workerPool.shutdown(timeoutMs);
  }

  // ─── Status ──────────────────────────────────────────────────────────────

  get poolSize(): number {
    return this.workerPool.size;
  }

  get busyCount(): number {
    return this.workerPool.busyCount + this.activePythonRunners.size;
  }

  get idleCount(): number {
    return this.workerPool.idleCount;
  }

  get queueDepth(): number {
    return this.workerPool.queueDepth;
  }
}
