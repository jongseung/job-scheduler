/**
 * Worker process — runs inside a child_process.fork().
 * Receives job execution messages via IPC, loads and runs TypeScript plugins.
 */
import type { WorkerMessage, WorkerResponse, PluginResult } from '@job-scheduler/core';
import type { JobPlugin, PluginContext, PluginLogger } from '@job-scheduler/core';

// Plugin cache — loaded once per worker lifetime
const pluginCache = new Map<string, JobPlugin>();

// AbortController per active execution — keyed by executionId
const activeControllers = new Map<string, AbortController>();

function loadPlugin(pluginName: string): JobPlugin {
  if (pluginCache.has(pluginName)) {
    return pluginCache.get(pluginName)!;
  }

  // Plugins are loaded from the compiled plugins package
  // The actual plugin path resolution is handled by the worker pool
  // which sets up the require path before forking
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require(`@job-scheduler/plugins/dist/${pluginName}`);
    const plugin: JobPlugin = mod.default || mod.createPlugin?.() || mod;
    pluginCache.set(pluginName, plugin);
    return plugin;
  } catch {
    throw new Error(`Plugin "${pluginName}" not found or failed to load`);
  }
}

function send(msg: WorkerResponse): void {
  if (process.send) {
    process.send(msg);
  }
}

function createPluginContext(executionId: string, input: PluginResult | undefined): { context: PluginContext; controller: AbortController } {
  const logger: PluginLogger = {
    info: (message, data) => send({ type: 'log', executionId, level: 'info', message, data }),
    warn: (message, data) => send({ type: 'log', executionId, level: 'warn', message, data }),
    error: (message, data) => send({ type: 'log', executionId, level: 'error', message, data }),
    debug: (message, data) => send({ type: 'log', executionId, level: 'debug', message, data }),
  };

  const controller = new AbortController();

  const context: PluginContext = {
    logger,
    reportProgress: (percent, message) => {
      send({ type: 'progress', executionId, percent, message });
    },
    input: input ?? null,
    signal: controller.signal,
    tempDir: process.env.TEMP_DIR || require('os').tmpdir(),
  };

  return { context, controller };
}

async function executeJob(msg: Extract<WorkerMessage, { type: 'execute' }>): Promise<void> {
  const { executionId, pluginName, params, input } = msg;

  try {
    const plugin = loadPlugin(pluginName);

    // Validate params if plugin supports it
    if (plugin.validateParams) {
      const validation = plugin.validateParams(params);
      if (!validation.valid) {
        send({
          type: 'error',
          executionId,
          error: `Parameter validation failed: ${validation.errors?.join(', ')}`,
        });
        return;
      }
    }

    const { context, controller } = createPluginContext(executionId, input);
    activeControllers.set(executionId, controller);

    try {
      const result = await plugin.execute(params, context);
      send({ type: 'completed', executionId, result });
    } finally {
      activeControllers.delete(executionId);
    }
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    send({
      type: 'error',
      executionId,
      error: error.message,
      stack: error.stack,
    });
  }
}

// ─── IPC Message Handler ────────────────────────────────────────────────────

process.on('message', async (msg: WorkerMessage) => {
  switch (msg.type) {
    case 'execute':
      await executeJob(msg);
      break;
    case 'cancel': {
      const controller = activeControllers.get(msg.executionId);
      if (controller) {
        controller.abort();
      }
      break;
    }
    case 'shutdown':
      // Graceful shutdown — exit after current job
      process.exit(0);
      break;
    case 'ping':
      send({ type: 'pong' });
      break;
  }
});

// Signal ready
send({ type: 'ready' });
