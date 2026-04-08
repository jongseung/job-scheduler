import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import type { WorkflowRepository } from '../../repositories/workflow-repository';
import type { JobRepository } from '../../repositories/job-repository';
import type { ExecutionDataRepository } from '../../repositories/execution-data-repository';
import type { JobRunner } from '../../runner/job-runner';
import type { SocketManager } from '../../realtime/socket-manager';
import type { SchedulerService } from '../../scheduler/scheduler-service';
import type { ScheduleConfig, ErrorPolicy, WorkflowStep, NotificationConfig } from '@job-scheduler/core';
import { WorkflowExecutor } from '../../workflow/executor';
import { validateDag } from '../../workflow/dag';
import { DEFAULT_ERROR_POLICY } from '@job-scheduler/core';

import type { JobResultsRepository } from '../../repositories/job-results-repository';

interface Deps {
  workflowRepo: WorkflowRepository;
  jobRepo: JobRepository;
  dataRepo: ExecutionDataRepository;
  jobRunner: JobRunner;
  socketManager: SocketManager;
  scheduler: SchedulerService;
  jobResultsRepo: JobResultsRepository;
  db: Database.Database;
}

interface WorkflowStepBody {
  id: string;
  pluginName: string;
  parameters?: Record<string, unknown>;
  dependsOn?: string[];
  errorPolicy?: ErrorPolicy;
  inputMapping?: { fromStepId: string; mappings: Record<string, string> };
}

interface WorkflowCreateBody {
  name: string;
  steps: WorkflowStepBody[];
  schedule?: ScheduleConfig;
  enabled?: boolean;
  notification?: NotificationConfig;
  inputSchema?: Record<string, unknown>;
}

interface WorkflowUpdateBody {
  name?: string;
  steps?: WorkflowStepBody[];
  schedule?: ScheduleConfig;
  enabled?: boolean;
  notification?: NotificationConfig;
  inputSchema?: Record<string, unknown>;
}

interface WorkflowRunBody {
  inputParams?: Record<string, unknown>;
}

const errorPolicySchema = {
  type: 'object',
  properties: {
    retryCount: { type: 'number', minimum: 0 },
    retryDelayMs: { type: 'number', minimum: 0 },
    onFailure: { type: 'string', enum: ['stop_workflow', 'continue_next', 'retry_then_stop'] },
    timeoutMs: { type: 'number', minimum: 0 },
  },
};

const scheduleSchema = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: ['cron', 'once', 'manual'] },
    cronExpression: { type: 'string' },
    runAt: { type: 'string' },
    timezone: { type: 'string' },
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

const stepSchema = {
  type: 'object',
  required: ['id', 'pluginName'],
  properties: {
    id: { type: 'string' },
    pluginName: { type: 'string' },
    parameters: { type: 'object', default: {} },
    dependsOn: { type: 'array', items: { type: 'string' }, default: [] },
    errorPolicy: errorPolicySchema,
    inputMapping: {
      type: 'object',
      properties: {
        fromStepId: { type: 'string' },
        mappings: { type: 'object' },
      },
    },
  },
};

const workflowCreateSchema = {
  body: {
    type: 'object',
    required: ['name', 'steps'],
    properties: {
      name: { type: 'string', minLength: 1 },
      steps: { type: 'array', minItems: 1, items: stepSchema },
      schedule: scheduleSchema,
      enabled: { type: 'boolean', default: true },
      notification: notificationSchema,
      inputSchema: { type: 'object' },
    },
  },
};

const workflowUpdateSchema = {
  body: {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 1 },
      steps: { type: 'array', minItems: 1, items: stepSchema },
      schedule: scheduleSchema,
      enabled: { type: 'boolean' },
      notification: notificationSchema,
      inputSchema: { type: 'object' },
    },
  },
};

function normalizeSteps(steps: WorkflowStepBody[]): WorkflowStep[] {
  return steps.map((s) => ({
    id: s.id,
    pluginName: s.pluginName,
    parameters: s.parameters ?? {},
    dependsOn: s.dependsOn ?? [],
    errorPolicy: s.errorPolicy ?? DEFAULT_ERROR_POLICY,
    inputMapping: s.inputMapping,
  }));
}

export function registerWorkflowRoutes(app: FastifyInstance, deps: Deps): void {
  const { workflowRepo, jobRepo, dataRepo, jobRunner, socketManager, scheduler, jobResultsRepo, db } = deps;

  // List all workflows
  app.get('/api/workflows', async () => {
    return workflowRepo.getAllWorkflows();
  });

  // Get workflow by ID
  app.get<{ Params: { id: string } }>('/api/workflows/:id', async (req, reply) => {
    const workflow = workflowRepo.getWorkflow(req.params.id);
    if (!workflow) return reply.status(404).send({ error: 'Workflow not found', code: 'NOT_FOUND' });
    return workflow;
  });

  // Create workflow
  app.post<{ Body: WorkflowCreateBody }>(
    '/api/workflows',
    { schema: workflowCreateSchema },
    async (req, reply) => {
      const steps = normalizeSteps(req.body.steps);

      // Validate duplicate step IDs
      const stepIds = new Set<string>();
      for (const step of steps) {
        if (stepIds.has(step.id)) {
          return reply.status(400).send({ error: `Duplicate step ID: "${step.id}"` });
        }
        stepIds.add(step.id);
      }

      // Validate DAG
      const errors = validateDag(steps);
      if (errors.length > 0) {
        return reply.status(400).send({ error: 'Invalid workflow DAG', details: errors });
      }

      return workflowRepo.createWorkflow({
        name: req.body.name,
        steps,
        schedule: req.body.schedule,
        enabled: req.body.enabled ?? true,
        notification: req.body.notification,
        inputSchema: req.body.inputSchema,
      });
    },
  );

  // Update workflow
  app.put<{ Params: { id: string }; Body: WorkflowUpdateBody }>(
    '/api/workflows/:id',
    { schema: workflowUpdateSchema },
    async (req, reply) => {
      if (req.body.steps) {
        const steps = normalizeSteps(req.body.steps);
        const errors = validateDag(steps);
        if (errors.length > 0) {
          return reply.status(400).send({ error: 'Invalid workflow DAG', details: errors });
        }
      }

      const updatePayload: Parameters<typeof workflowRepo.updateWorkflow>[1] = {
        ...req.body,
        steps: req.body.steps ? normalizeSteps(req.body.steps) : undefined,
      };
      const updated = workflowRepo.updateWorkflow(req.params.id, updatePayload);
      if (!updated) return reply.status(404).send({ error: 'Workflow not found', code: 'NOT_FOUND' });

      if (req.body.schedule !== undefined && updated.schedule) {
        scheduler.addSchedule({ id: updated.id, type: 'workflow', schedule: updated.schedule });
      }

      return updated;
    },
  );

  // Delete workflow
  app.delete<{ Params: { id: string } }>('/api/workflows/:id', async (req, reply) => {
    const deleted = workflowRepo.deleteWorkflow(req.params.id);
    if (!deleted) return reply.status(404).send({ error: 'Workflow not found', code: 'NOT_FOUND' });
    scheduler.removeSchedule(req.params.id);
    return { success: true };
  });

  // Run workflow manually
  app.post<{ Params: { id: string }; Body: WorkflowRunBody }>('/api/workflows/:id/run', async (req, reply) => {
    const workflow = workflowRepo.getWorkflow(req.params.id);
    if (!workflow) return reply.status(404).send({ error: 'Workflow not found', code: 'NOT_FOUND' });

    const inputParams = (req.body as WorkflowRunBody)?.inputParams;
    const execution = workflowRepo.createExecution(workflow.id, inputParams);

    const executor = new WorkflowExecutor(jobRunner, jobRepo, workflowRepo, dataRepo, jobResultsRepo);

    // Wire up events to Socket.IO
    executor.on('step:failed', (wfExecId: string, stepId: string, _err: Error) => {
      socketManager.emitWorkflowStepChange({
        workflowExecutionId: wfExecId,
        stepId,
        status: 'failed',
      });
    });

    executor.on('workflow:completed', (wfExecId: string, status: string) => {
      socketManager.emitWorkflowStepChange({
        workflowExecutionId: wfExecId,
        stepId: '__workflow__',
        status: 'completed',
      });

      // Notification handled by NotificationService (chatId-based)
      if (workflow.notification?.enabled) {
        const shouldNotify =
          (status === 'completed' && workflow.notification.onSuccess) ||
          (status !== 'completed' && workflow.notification.onFailure);

        if (shouldNotify) {
          // No-op: workflow notifications via chatId not yet wired to a workflow notification service
        }
      }
    });

    // Execute asynchronously
    executor.execute(workflow, execution).catch((err) => {
      console.error('Workflow execution failed:', err);
    });

    return { workflowExecutionId: execution.id, status: 'running' };
  });

  // Cancel a running workflow execution
  app.post<{ Params: { id: string } }>('/api/workflows/:id/cancel', async (req, reply) => {
    const workflow = workflowRepo.getWorkflow(req.params.id);
    if (!workflow) return reply.status(404).send({ error: 'Workflow not found', code: 'NOT_FOUND' });

    const execs = workflowRepo.getExecutionsByWorkflowId(req.params.id, 10);
    const running = execs.find((e) => e.status === 'running');
    if (!running) return reply.status(400).send({ error: 'No running execution' });

    // Cancel all running job executions belonging to this workflow execution
    const jobExecs = db
      .prepare("SELECT id FROM job_executions WHERE workflow_execution_id=? AND status='running'")
      .all(running.id) as Array<{ id: string }>;
    for (const je of jobExecs) {
      jobRunner.cancelJob(je.id);
    }

    // Mark workflow execution as cancelled
    workflowRepo.updateExecution(running.id, { status: 'failed', endTime: new Date().toISOString() });

    socketManager.emitWorkflowStepChange({
      workflowExecutionId: running.id,
      stepId: '__workflow__',
      status: 'cancelled',
    });

    return { success: true, cancelled: running.id };
  });

  // Get executions for a workflow
  app.get<{ Params: { id: string }; Querystring: { limit?: string } }>(
    '/api/workflows/:id/executions',
    async (req) => {
      const limit = Math.min(parseInt(req.query.limit ?? '50', 10), 500);
      return workflowRepo.getExecutionsByWorkflowId(req.params.id, limit);
    },
  );

  // Clone a workflow
  app.post<{ Params: { id: string } }>('/api/workflows/:id/clone', async (req, reply) => {
    const wf = workflowRepo.getWorkflow(req.params.id);
    if (!wf) return reply.status(404).send({ error: 'Not found' });

    const cloned = workflowRepo.createWorkflow({
      name: `${wf.name} (copy)`,
      steps: wf.steps,
      schedule: undefined,
      enabled: false,
      notification: wf.notification,
      inputSchema: wf.inputSchema,
    });
    return cloned;
  });

  // Export a workflow as JSON
  app.get<{ Params: { id: string } }>('/api/workflows/:id/export', async (req, reply) => {
    const wf = workflowRepo.getWorkflow(req.params.id);
    if (!wf) return reply.status(404).send({ error: 'Not found' });

    const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...exportData } = wf;
    reply.header('Content-Disposition', `attachment; filename=workflow-${wf.name}.json`);
    return exportData;
  });

  // Import a workflow from exported JSON
  app.post<{ Body: Record<string, unknown> }>('/api/workflows/import', async (req, reply) => {
    const data = req.body;
    const steps = Array.isArray(data.steps) ? (data.steps as WorkflowStep[]) : [];
    const errors = validateDag(steps);
    if (errors.length > 0) {
      return reply.status(400).send({ error: 'Invalid DAG', details: errors });
    }
    return workflowRepo.createWorkflow({
      name: (data.name as string) ?? 'Imported Workflow',
      steps,
      schedule: data.schedule as WorkflowCreateBody['schedule'],
      enabled: typeof data.enabled === 'boolean' ? data.enabled : false,
      notification: data.notification as NotificationConfig | undefined,
      inputSchema: data.inputSchema as Record<string, unknown> | undefined,
    });
  });
}
