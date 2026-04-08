import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import type { JobRepository } from '../../repositories/job-repository';
import type { JobRunner } from '../../runner/job-runner';
import type { SocketManager } from '../../realtime/socket-manager';
import type { SchedulerService } from '../../scheduler/scheduler-service';
import type { JobResultsRepository } from '../../repositories/job-results-repository';
import type { NotificationService } from '../../notifications/notification-service';
import type { PluginRegistry } from '../../plugins/registry';
import type { ScheduleConfig, ErrorPolicy, NotificationConfig, DataDestination } from '@job-scheduler/core';
import { DEFAULT_ERROR_POLICY } from '@job-scheduler/core';
import { DataDestinationService } from '../../services/data-destination-service';
import { executeAndTrack } from '../../runner/execution-orchestrator';
import Ajv from 'ajv';

const ajv = new Ajv({ allErrors: true, coerceTypes: true });

function validateParameters(
  params: Record<string, unknown>,
  schema: unknown,
): { valid: boolean; errors?: string[] } {
  try {
    const validate = ajv.compile(schema as Record<string, unknown>);
    const valid = validate({ ...params });
    if (!valid && validate.errors) {
      const errors = validate.errors.map((e) => {
        const ep = e as unknown as Record<string, unknown>;
        const field = ep.instancePath
          ? String(ep.instancePath).slice(1)
          : (ep.params as Record<string, unknown>)?.['missingProperty'] ?? 'unknown';
        return `${field}: ${e.message}`;
      });
      return { valid: false, errors };
    }
    return { valid: true };
  } catch {
    // If schema is malformed, skip validation
    return { valid: true };
  }
}

interface Deps {
  jobRepo: JobRepository;
  jobRunner: JobRunner;
  socketManager: SocketManager;
  scheduler: SchedulerService;
  jobResultsRepo: JobResultsRepository;
  notificationService?: NotificationService;
  pluginRegistry: PluginRegistry;
  db: Database.Database;
}

interface JobCreateBody {
  name: string;
  pluginName: string;
  parameters?: Record<string, unknown>;
  schedule?: ScheduleConfig;
  errorPolicy?: ErrorPolicy;
  enabled?: boolean;
  saveResults?: boolean;
  notification?: NotificationConfig;
  tags?: string[];
  group?: string;
  dataDestination?: DataDestination;
}

interface JobUpdateBody {
  name?: string;
  pluginName?: string;
  parameters?: Record<string, unknown>;
  schedule?: ScheduleConfig;
  errorPolicy?: ErrorPolicy;
  enabled?: boolean;
  saveResults?: boolean;
  notification?: NotificationConfig;
  tags?: string[];
  group?: string;
  dataDestination?: DataDestination;
}

const scheduleSchema = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: ['cron', 'once', 'manual'] },
    cronExpression: { type: 'string' },
    runAt: { type: 'string' },
    timezone: { type: 'string' },
  },
};

const errorPolicySchema = {
  type: 'object',
  properties: {
    retryCount: { type: 'number', minimum: 0 },
    retryDelayMs: { type: 'number', minimum: 0 },
    onFailure: { type: 'string', enum: ['stop_workflow', 'continue_next', 'retry_then_stop'] },
  },
};

const notificationSchema = {
  type: 'object',
  properties: {
    enabled: { type: 'boolean' },
    onFailure: { type: 'boolean' },
    onSuccess: { type: 'boolean' },
    chatId: { type: 'string' },
  },
};

const dataDestinationSchema = {
  type: 'object',
  properties: {
    enabled: { type: 'boolean' },
    dbType: { type: 'string', enum: ['mysql', 'mssql', 'postgresql', 'sqlite'] },
    connectionString: { type: 'string' },
    tableName: { type: 'string' },
    autoCreateTable: { type: 'boolean' },
    validateSchema: { type: 'boolean' },
    columnMapping: { type: 'object' },
    addTimestamp: { type: 'boolean' },
    validated: { type: 'boolean' },
  },
};

const jobCreateSchema = {
  body: {
    type: 'object',
    required: ['name', 'pluginName'],
    properties: {
      name: { type: 'string', minLength: 1 },
      pluginName: { type: 'string', minLength: 1 },
      parameters: { type: 'object', default: {} },
      enabled: { type: 'boolean', default: true },
      saveResults: { type: 'boolean', default: true },
      schedule: scheduleSchema,
      errorPolicy: errorPolicySchema,
      notification: notificationSchema,
      tags: { type: 'array', items: { type: 'string' } },
      group: { type: 'string' },
      dataDestination: dataDestinationSchema,
    },
  },
};

const jobUpdateSchema = {
  body: {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 1 },
      pluginName: { type: 'string', minLength: 1 },
      parameters: { type: 'object' },
      enabled: { type: 'boolean' },
      saveResults: { type: 'boolean' },
      schedule: scheduleSchema,
      errorPolicy: errorPolicySchema,
      notification: notificationSchema,
      tags: { type: 'array', items: { type: 'string' } },
      group: { type: 'string' },
      dataDestination: dataDestinationSchema,
    },
  },
};

export function registerJobRoutes(app: FastifyInstance, deps: Deps): void {
  const { jobRepo, jobRunner, socketManager, scheduler, jobResultsRepo, notificationService, pluginRegistry, db } = deps;
  const dataDestinationService = new DataDestinationService();

  // List all jobs (with optional filter: tag, group, search)
  app.get<{ Querystring: { tag?: string; group?: string; search?: string } }>(
    '/api/jobs',
    async (req) => {
      const { tag, group, search } = req.query;
      if (tag) return jobRepo.findByTag(tag);
      if (group) return jobRepo.findByGroup(group);
      if (search) return jobRepo.findBySearch(search);
      return jobRepo.getAllJobsWithLastRun();
    },
  );

  // Get all tags
  app.get('/api/jobs/tags', async () => {
    return jobRepo.getAllTags();
  });

  // Get all groups
  app.get('/api/jobs/groups', async () => {
    return jobRepo.getAllGroups();
  });

  // Get job by ID
  app.get<{ Params: { id: string } }>('/api/jobs/:id', async (req, reply) => {
    const job = jobRepo.getJob(req.params.id);
    if (!job) return reply.status(404).send({ error: 'Job not found', code: 'NOT_FOUND' });
    return job;
  });

  // Create job
  app.post<{ Body: JobCreateBody }>(
    '/api/jobs',
    { schema: jobCreateSchema },
    async (req) => {
      return jobRepo.createJob({
        name: req.body.name,
        pluginName: req.body.pluginName,
        parameters: req.body.parameters ?? {},
        schedule: req.body.schedule,
        errorPolicy: req.body.errorPolicy ?? DEFAULT_ERROR_POLICY,
        enabled: req.body.enabled ?? true,
        saveResults: req.body.saveResults ?? true,
        notification: req.body.notification,
        tags: req.body.tags,
        group: req.body.group,
        dataDestination: req.body.dataDestination,
      });
    },
  );

  // Update job (full replace)
  app.put<{ Params: { id: string }; Body: JobUpdateBody }>(
    '/api/jobs/:id',
    { schema: jobUpdateSchema },
    async (req, reply) => {
      const updated = jobRepo.updateJob(req.params.id, req.body);
      if (!updated) return reply.status(404).send({ error: 'Job not found', code: 'NOT_FOUND' });

      // Re-schedule if schedule changed
      if (req.body.schedule !== undefined && updated.schedule) {
        scheduler.addSchedule({ id: updated.id, type: 'job', schedule: updated.schedule });
      }

      return updated;
    },
  );

  // Partial update job (e.g. toggle enabled)
  app.patch<{ Params: { id: string }; Body: JobUpdateBody }>(
    '/api/jobs/:id',
    { schema: jobUpdateSchema },
    async (req, reply) => {
      const updated = jobRepo.updateJob(req.params.id, req.body);
      if (!updated) return reply.status(404).send({ error: 'Job not found', code: 'NOT_FOUND' });

      // Re-schedule if schedule changed
      if (req.body.schedule !== undefined && updated.schedule) {
        scheduler.addSchedule({ id: updated.id, type: 'job', schedule: updated.schedule });
      }

      return updated;
    },
  );

  // Delete job
  app.delete<{ Params: { id: string } }>('/api/jobs/:id', async (req, reply) => {
    const job = jobRepo.getJob(req.params.id);
    if (!job) return reply.status(404).send({ error: 'Job not found', code: 'NOT_FOUND' });

    // Check for running executions
    const recentExecs = jobRepo.getExecutionsByJobId(req.params.id, 1);
    if (recentExecs.length > 0 && recentExecs[0].status === 'running') {
      return reply.status(409).send({ error: 'Cannot delete a job while it is running. Cancel the execution first.', code: 'CONFLICT' });
    }

    // Cascade delete in a transaction
    const deleteAll = db.transaction(() => {
      const execs = jobRepo.getExecutionsByJobId(req.params.id, 10000);
      for (const exec of execs) {
        db.prepare('DELETE FROM job_results WHERE execution_id=?').run(exec.id);
        db.prepare('DELETE FROM execution_logs WHERE execution_id=?').run(exec.id);
      }
      db.prepare('DELETE FROM job_executions WHERE job_id=?').run(req.params.id);
      jobRepo.deleteJob(req.params.id);
    });
    deleteAll();

    scheduler.removeSchedule(req.params.id);
    return { success: true };
  });

  // Clone job
  app.post<{ Params: { id: string } }>('/api/jobs/:id/clone', async (req, reply) => {
    const original = jobRepo.getJob(req.params.id);
    if (!original) return reply.status(404).send({ error: 'Job not found', code: 'NOT_FOUND' });

    const cloned = jobRepo.createJob({
      name: `${original.name} (copy)`,
      pluginName: original.pluginName,
      parameters: original.parameters,
      schedule: undefined,
      errorPolicy: original.errorPolicy,
      enabled: false,
      saveResults: original.saveResults,
      notification: original.notification,
      tags: original.tags,
      group: original.group,
    });

    return cloned;
  });

  // Run job manually
  app.post<{ Params: { id: string } }>('/api/jobs/:id/run', async (req, reply) => {
    const job = jobRepo.getJob(req.params.id);
    if (!job) return reply.status(404).send({ error: 'Job not found', code: 'NOT_FOUND' });

    // Validate parameters against plugin schema
    const plugin = pluginRegistry.get(job.pluginName);
    if (plugin?.metadata?.parameterSchema) {
      const result = validateParameters(job.parameters, plugin.metadata.parameterSchema);
      if (!result.valid) {
        return reply.status(400).send({
          error: 'Invalid parameters',
          code: 'INVALID_PARAMETERS',
          details: result.errors,
        });
      }
    }

    const execution = jobRepo.createExecution(job.id);

    // Fire-and-forget — orchestrator handles the full lifecycle
    void executeAndTrack(job, execution.id, {
      jobRepo, jobRunner, socketManager, jobResultsRepo, notificationService, dataDestinationService,
    });

    return { executionId: execution.id, status: 'running' };
  });

  // Cancel a running job execution
  app.post<{ Params: { id: string } }>('/api/jobs/:id/cancel', async (req, reply) => {
    const job = jobRepo.getJob(req.params.id);
    if (!job) return reply.status(404).send({ error: 'Job not found', code: 'NOT_FOUND' });

    // Find the running execution for this job
    const executions = jobRepo.getExecutionsByJobId(job.id, 1);
    const running = executions.find((e) => e.status === 'running');
    if (!running) return reply.status(409).send({ error: 'No running execution found for this job', code: 'CONFLICT' });

    // Signal cancellation
    jobRunner.cancelJob(running.id);

    // Update execution status to cancelled
    jobRepo.updateExecution(running.id, {
      status: 'cancelled',
      endTime: new Date().toISOString(),
      error: 'Cancelled by user',
    });

    socketManager.emitJobStatusChange({
      executionId: running.id,
      jobId: job.id,
      oldStatus: 'running',
      newStatus: 'cancelled',
    });

    return { executionId: running.id, status: 'cancelled' };
  });

  // Get executions for a job
  app.get<{ Params: { id: string }; Querystring: { limit?: string } }>(
    '/api/jobs/:id/executions',
    async (req) => {
      const limit = Math.min(parseInt(req.query.limit ?? '50', 10), 500);
      return jobRepo.getExecutionsByJobId(req.params.id, limit);
    },
  );

  // Get stats for a job
  app.get<{ Params: { id: string } }>('/api/jobs/:id/stats', async (req, reply) => {
    const job = jobRepo.getJob(req.params.id);
    if (!job) return reply.status(404).send({ error: 'Job not found', code: 'NOT_FOUND' });

    const stats = jobRepo.getJobStats(req.params.id);
    const lastExecution = jobRepo.getLastExecutionByJobId(req.params.id);

    return {
      ...stats,
      lastRunAt: lastExecution?.endTime ?? lastExecution?.startTime ?? null,
      lastStatus: lastExecution?.status ?? null,
      lastExecution: lastExecution
        ? { status: lastExecution.status, endTime: lastExecution.endTime, durationMs: lastExecution.durationMs }
        : null,
    };
  });
}
