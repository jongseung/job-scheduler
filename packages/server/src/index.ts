import path from 'path';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { getDatabase, runMigrations, checkIntegrity, closeDatabase } from './db/connection';
import { LogBuffer } from './db/log-buffer';
import { JobRepository } from './repositories/job-repository';
import { WorkflowRepository } from './repositories/workflow-repository';
import { ExecutionDataRepository } from './repositories/execution-data-repository';
import { PluginRegistry } from './plugins/registry';
import { PluginLoader } from './plugins/loader';
import { JobRunner } from './runner/job-runner';
import { detectPythonCommand } from './runner/python-runner';
import { SchedulerService } from './scheduler/scheduler-service';
import { WorkflowExecutor } from './workflow/executor';
import { SocketManager } from './realtime/socket-manager';
import { registerJobRoutes } from './api/routes/jobs';
import { registerWorkflowRoutes } from './api/routes/workflows';
import { registerExecutionRoutes } from './api/routes/executions';
import { registerPluginRoutes } from './api/routes/plugins';
import { registerHealthRoutes } from './api/routes/health';
import { registerResultRoutes } from './api/routes/results';
import { registerEnvRoutes } from './api/routes/env';
import { registerDataDestinationRoutes } from './api/routes/data-destination';
import { JobResultsRepository } from './repositories/job-results-repository';
import { EnvVariableRepository } from './repositories/env-variable-repository';
import { NotificationService } from './notifications/notification-service';
import { DataDestinationService } from './services/data-destination-service';
import { executeAndTrack } from './runner/execution-orchestrator';
import { DEFAULT_CONFIG, type AppConfig } from '@job-scheduler/core';
import { createAuthHook } from './api/middleware/auth';
import { registerErrorHandler } from './api/error-handler';
import fs from 'fs';

async function loadConfig(): Promise<AppConfig> {
  const configPath = process.env.CONFIG_PATH || path.join(process.cwd(), 'config.json');
  let fileConfig: Partial<AppConfig> = {};

  if (fs.existsSync(configPath)) {
    try {
      fileConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      console.log(`Loaded config from ${configPath}`);
    } catch (err) {
      console.error(`Failed to parse config file: ${configPath}`, err);
      process.exit(1);
    }
  }

  return { ...DEFAULT_CONFIG, ...fileConfig };
}

async function main(): Promise<void> {
  const startTime = new Date();
  const config = await loadConfig();

  // Ensure data directory exists
  const dataDir = path.resolve(config.dataDir);
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  // Database
  const dbPath = path.join(dataDir, 'scheduler.sqlite');
  const db = getDatabase(dbPath);
  console.log('Database connected');

  if (!checkIntegrity(db)) {
    console.error('Database integrity check failed!');
    process.exit(1);
  }

  runMigrations(db);
  console.log('Migrations applied');

  // Fix 3: Recover orphaned executions from previous crashes
  const orphanedJobs = db.prepare(
    "UPDATE job_executions SET status='failed', error='Server restarted during execution', end_time=datetime('now') WHERE status IN ('running','queued','pending')",
  ).run();
  const orphanedWorkflows = db.prepare(
    "UPDATE workflow_executions SET status='failed', end_time=datetime('now') WHERE status='running'",
  ).run();
  if (orphanedJobs.changes > 0 || orphanedWorkflows.changes > 0) {
    console.log(`Recovered ${orphanedJobs.changes} orphaned job executions, ${orphanedWorkflows.changes} workflow executions`);
  }

  // Log buffer
  const logBuffer = new LogBuffer(db);
  logBuffer.start();

  // Repositories
  const jobRepo = new JobRepository(db);
  const workflowRepo = new WorkflowRepository(db);
  const dataRepo = new ExecutionDataRepository(db, dataDir);
  dataRepo.initialize();
  const jobResultsRepo = new JobResultsRepository(db);
  const envRepo = new EnvVariableRepository(db);
  const notificationService = new NotificationService(config.notificationApiUrl);
  const dataDestinationService = new DataDestinationService();
  // Plugin system
  const pluginRegistry = new PluginRegistry();
  const pluginLoader = new PluginLoader(pluginRegistry, {
    dataDir,
    tempDir: path.join(dataDir, 'temp'),
  });

  // Load built-in plugins
  const builtinPluginsDir = path.join(__dirname, '..', '..', 'plugins', 'dist');
  const pythonPluginsDir = path.join(__dirname, '..', '..', 'plugins', 'python');
  const loaded: string[] = [];

  if (fs.existsSync(builtinPluginsDir)) {
    loaded.push(...(await pluginLoader.loadFromDirectory(builtinPluginsDir)));
  }
  if (fs.existsSync(pythonPluginsDir)) {
    loaded.push(...(await pluginLoader.loadFromDirectory(pythonPluginsDir)));
  }

  // Also load from user plugins directory
  const userPluginsDir = path.join(process.cwd(), 'plugins');
  if (fs.existsSync(userPluginsDir)) {
    loaded.push(...(await pluginLoader.loadFromDirectory(userPluginsDir)));
  }

  console.log(`Loaded ${loaded.length} plugins: ${loaded.join(', ') || '(none)'}`);

  // Detect Python
  try {
    const pyCmd = await detectPythonCommand();
    console.log(`Python detected: ${pyCmd}`);
  } catch {
    console.warn('Python not found — Python plugins will not be available');
  }

  // Job runner
  const jobRunner = new JobRunner(pluginRegistry, config);
  await jobRunner.start();
  console.log(`Worker pool started (size: ${config.workerPoolSize})`);

  // Wire runner events to log buffer and socket
  const socketManager = new SocketManager();

  jobRunner.on('job:progress', (execId: string, percent: number, message?: string) => {
    jobRepo.updateExecution(execId, { progress: percent, progressMessage: message });
    socketManager.emitJobProgress({ executionId: execId, jobId: '', progress: percent, message });
    socketManager.emitWorkerPoolUpdate({
      busy: jobRunner.busyCount,
      idle: jobRunner.idleCount,
      queueDepth: jobRunner.queueDepth,
      size: jobRunner.poolSize,
    });
  });

  jobRunner.on('job:log', (execId: string, level: string, message: string, data?: Record<string, unknown>) => {
    const entry = {
      executionId: execId,
      level: level as 'info' | 'warn' | 'error' | 'debug',
      message,
      timestamp: new Date().toISOString(),
      data,
    };
    logBuffer.append(entry);
    socketManager.emitLogEntry(entry);
  });

  // Scheduler
  const scheduler = new SchedulerService();

  scheduler.on('trigger', async (id: string, type: 'job' | 'workflow') => {
    try {
      if (type === 'job') {
        const job = jobRepo.getJob(id);
        if (!job || !job.enabled) return;

        // Feature 3: Skip if already running
        if (job.schedule?.skipIfRunning) {
          const recent = jobRepo.getExecutionsByJobId(job.id, 1);
          if (recent.length > 0 && recent[0].status === 'running') {
            console.log(`Skipping scheduled job "${job.name}" — already running`);
            if (job.schedule) {
              scheduler.reschedule({ id: job.id, type: 'job', schedule: job.schedule });
            }
            return;
          }
        }

        const execution = jobRepo.createExecution(job.id);
        const timeoutMs = job.errorPolicy?.timeoutMs;

        await executeAndTrack(job, execution.id, {
          jobRepo, jobRunner, socketManager, jobResultsRepo, notificationService, dataDestinationService,
        }, timeoutMs ? { timeoutMs } : undefined);

        // Reschedule
        if (job.schedule) {
          scheduler.reschedule({ id: job.id, type: 'job', schedule: job.schedule });
        }
      }
      if (type === 'workflow') {
        const workflow = workflowRepo.getWorkflow(id);
        if (!workflow || !workflow.enabled) return;

        const wfExecution = workflowRepo.createExecution(workflow.id);
        const executor = new WorkflowExecutor(jobRunner, jobRepo, workflowRepo, dataRepo, jobResultsRepo);

        try {
          await executor.execute(workflow, wfExecution);
        } catch (err) {
          console.error(`Scheduled workflow "${id}" execution error:`, err);
        }

        // Reschedule
        if (workflow.schedule) {
          scheduler.reschedule({ id: workflow.id, type: 'workflow', schedule: workflow.schedule });
        }
      }
    } catch (err) {
      console.error(`Scheduled ${type} "${id}" failed:`, err);
    }
  });

  // Load schedules
  const scheduledJobs = jobRepo.getScheduledJobs();
  const scheduledWorkflows = workflowRepo.getScheduledWorkflows();
  scheduler.loadSchedules([
    ...scheduledJobs.filter((j) => j.schedule).map((j) => ({ id: j.id, type: 'job' as const, schedule: j.schedule! })),
    ...scheduledWorkflows.filter((w) => w.schedule).map((w) => ({ id: w.id, type: 'workflow' as const, schedule: w.schedule! })),
  ]);
  scheduler.start();
  console.log(`Scheduler started (${scheduler.scheduledCount} scheduled items)`);

  // Feature 4: Execution history auto-cleanup
  const runCleanup = () => {
    const purgedLogs = db.prepare("DELETE FROM execution_logs WHERE timestamp < datetime('now', ?)").run(`-${config.logRetentionDays} days`);
    const purgedData = dataRepo.purgeOlderThan(config.dataRetentionDays);
    const purgedExecs = db.prepare("DELETE FROM job_executions WHERE created_at < datetime('now', ?)").run(`-${config.logRetentionDays} days`);
    const purgedResults = jobResultsRepo.purgeOlderThan(config.dataRetentionDays);
    if (purgedLogs.changes > 0 || purgedData > 0 || purgedExecs.changes > 0 || purgedResults > 0) {
      console.log(`Cleanup: ${purgedLogs.changes} logs, ${purgedData} data files, ${purgedExecs.changes} executions, ${purgedResults} result rows purged`);
    }
  };
  // Run once on startup after a short delay, then every 24 hours
  setTimeout(runCleanup, 5000);
  setInterval(runCleanup, 24 * 60 * 60 * 1000);

  // Fastify server
  const app = Fastify({ logger: false });
  await app.register(cors, { origin: true });

  // API key authentication (only when apiKey is set in config)
  app.addHook('onRequest', createAuthHook(config.apiKey));

  // Standardized error responses
  registerErrorHandler(app);

  // Request logging (skip health checks and non-API routes)
  app.addHook('onResponse', (req, reply, done) => {
    if (req.url === '/api/health' || !req.url.startsWith('/api/')) {
      done();
      return;
    }
    const duration = reply.elapsedTime ? reply.elapsedTime.toFixed(0) : '?';
    console.log(`[API] ${req.method} ${req.url} ${reply.statusCode} ${duration}ms`);
    done();
  });

  // Register routes
  registerJobRoutes(app, { jobRepo, jobRunner, socketManager, scheduler, jobResultsRepo, notificationService, pluginRegistry, db });
  registerWorkflowRoutes(app, { workflowRepo, jobRepo, dataRepo, jobRunner, socketManager, scheduler, jobResultsRepo, db });
  registerExecutionRoutes(app, { jobRepo });
  registerPluginRoutes(app, { pluginRegistry, pluginLoader, userPluginsDir });
  registerHealthRoutes(app, { db, jobRunner, startTime, dbPath });
  registerResultRoutes(app, { jobResultsRepo });
  registerEnvRoutes(app, { envRepo });
  registerDataDestinationRoutes(app);

  // Serve dashboard static files (built React app)
  const dashboardDir = path.join(__dirname, '..', '..', 'dashboard', 'dist');
  if (fs.existsSync(dashboardDir)) {
    await app.register(fastifyStatic, {
      root: dashboardDir,
      prefix: '/',
      wildcard: false,
    });

    // SPA fallback: serve index.html for non-API routes
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/socket.io/')) {
        reply.status(404).send({ error: 'Not found' });
      } else {
        reply.sendFile('index.html');
      }
    });
    console.log(`Dashboard served from ${dashboardDir}`);
  } else {
    console.warn(`Dashboard not found at ${dashboardDir} — run 'npm run build:dashboard' first`);
  }

  // Start HTTP server and attach Socket.IO
  await app.ready();
  const httpServer = app.server;
  socketManager.attach(httpServer);

  await app.listen({ port: config.port, host: config.host });
  console.log(JSON.stringify({
    event: 'server_started',
    port: config.port,
    plugins: loaded.length,
    workers: config.workerPoolSize,
    scheduled: scheduler.scheduledCount,
    timestamp: new Date().toISOString(),
  }));

  // ─── Graceful Shutdown ──────────────────────────────────────────────────
  const shutdown = async (signal: string) => {
    console.log(`\n${signal} received — shutting down gracefully...`);

    // 1. Stop scheduler
    scheduler.stop();

    // 2. Stop accepting new connections
    await app.close();

    // 3. Shutdown job runner (waits for running jobs)
    await jobRunner.shutdown(60000);

    // 4. Flush logs
    logBuffer.stop();

    // 5. Close Socket.IO
    await socketManager.close();

    // 6. Cleanup plugins
    await pluginRegistry.cleanup();

    // 7. Close database
    closeDatabase();

    console.log('Shutdown complete');
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  // Windows: handle Ctrl+C
  if (process.platform === 'win32') { // eslint-disable-line no-restricted-syntax
    const rl = require('readline').createInterface({ input: process.stdin });
    rl.on('SIGINT', () => process.emit('SIGINT' as never));
  }
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
