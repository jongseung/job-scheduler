import type Database from 'better-sqlite3';
import { v4 as uuid } from 'uuid';
import type { WorkflowDefinition, WorkflowExecution, WorkflowStatus } from '@job-scheduler/core';

export class WorkflowRepository {
  private stmts!: ReturnType<WorkflowRepository['prepareStatements']>;

  constructor(private db: Database.Database) {
    this.stmts = this.prepareStatements();
  }

  private prepareStatements() {
    return {
      insert: this.db.prepare(
        `INSERT INTO workflows (id, name, steps, schedule, enabled, notification, input_schema) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ),
      update: this.db.prepare(
        `UPDATE workflows SET name=?, steps=?, schedule=?, enabled=?, notification=?, input_schema=?, updated_at=datetime('now') WHERE id=?`,
      ),
      findById: this.db.prepare('SELECT * FROM workflows WHERE id=?'),
      findAll: this.db.prepare('SELECT * FROM workflows ORDER BY created_at DESC'),
      findScheduled: this.db.prepare('SELECT * FROM workflows WHERE enabled=1 AND schedule IS NOT NULL'),
      delete: this.db.prepare('DELETE FROM workflows WHERE id=?'),

      insertExecution: this.db.prepare(
        `INSERT INTO workflow_executions (id, workflow_id, status, step_statuses, input_params) VALUES (?, ?, ?, ?, ?)`,
      ),
      updateExecution: this.db.prepare(
        `UPDATE workflow_executions SET status=?, step_statuses=?, start_time=?, end_time=?, duration_ms=? WHERE id=?`,
      ),
      findExecutionById: this.db.prepare('SELECT * FROM workflow_executions WHERE id=?'),
      findExecutionsByWorkflowId: this.db.prepare(
        'SELECT * FROM workflow_executions WHERE workflow_id=? ORDER BY created_at DESC LIMIT ?',
      ),
    };
  }

  // ─── Workflows ──────────────────────────────────────────────────────────

  createWorkflow(workflow: Omit<WorkflowDefinition, 'id' | 'createdAt' | 'updatedAt'>): WorkflowDefinition {
    const id = uuid();
    this.stmts.insert.run(
      id,
      workflow.name,
      JSON.stringify(workflow.steps),
      workflow.schedule ? JSON.stringify(workflow.schedule) : null,
      workflow.enabled ? 1 : 0,
      workflow.notification ? JSON.stringify(workflow.notification) : null,
      workflow.inputSchema ? JSON.stringify(workflow.inputSchema) : '{}',
    );
    return this.getWorkflow(id)!;
  }

  getWorkflow(id: string): WorkflowDefinition | undefined {
    const row = this.stmts.findById.get(id) as Record<string, unknown> | undefined;
    return row ? this.rowToWorkflow(row) : undefined;
  }

  getAllWorkflows(): WorkflowDefinition[] {
    const rows = this.stmts.findAll.all() as Record<string, unknown>[];
    return rows.map((r) => this.rowToWorkflow(r));
  }

  getScheduledWorkflows(): WorkflowDefinition[] {
    const rows = this.stmts.findScheduled.all() as Record<string, unknown>[];
    return rows.map((r) => this.rowToWorkflow(r));
  }

  updateWorkflow(id: string, updates: Partial<Omit<WorkflowDefinition, 'id' | 'createdAt' | 'updatedAt'>>): WorkflowDefinition | undefined {
    const existing = this.getWorkflow(id);
    if (!existing) return undefined;

    const merged = { ...existing, ...updates };
    this.stmts.update.run(
      merged.name,
      JSON.stringify(merged.steps),
      merged.schedule ? JSON.stringify(merged.schedule) : null,
      merged.enabled ? 1 : 0,
      merged.notification ? JSON.stringify(merged.notification) : null,
      merged.inputSchema ? JSON.stringify(merged.inputSchema) : '{}',
      id,
    );
    return this.getWorkflow(id);
  }

  deleteWorkflow(id: string): boolean {
    const result = this.stmts.delete.run(id);
    return result.changes > 0;
  }

  // ─── Workflow Executions ────────────────────────────────────────────────

  createExecution(workflowId: string, inputParams?: Record<string, unknown>): WorkflowExecution {
    const id = uuid();
    this.stmts.insertExecution.run(
      id,
      workflowId,
      'pending',
      '{}',
      inputParams ? JSON.stringify(inputParams) : null,
    );
    return this.getExecution(id)!;
  }

  getExecution(id: string): WorkflowExecution | undefined {
    const row = this.stmts.findExecutionById.get(id) as Record<string, unknown> | undefined;
    return row ? this.rowToExecution(row) : undefined;
  }

  getExecutionsByWorkflowId(workflowId: string, limit: number = 50): WorkflowExecution[] {
    const rows = this.stmts.findExecutionsByWorkflowId.all(workflowId, limit) as Record<string, unknown>[];
    return rows.map((r) => this.rowToExecution(r));
  }

  updateExecution(
    id: string,
    updates: Partial<Pick<WorkflowExecution, 'status' | 'stepStatuses' | 'startTime' | 'endTime' | 'durationMs'>>,
  ): WorkflowExecution | undefined {
    const existing = this.getExecution(id);
    if (!existing) return undefined;

    const merged = { ...existing, ...updates };
    this.stmts.updateExecution.run(
      merged.status,
      JSON.stringify(merged.stepStatuses),
      merged.startTime ?? null,
      merged.endTime ?? null,
      merged.durationMs ?? null,
      id,
    );
    return this.getExecution(id);
  }

  // ─── Row Mappers ──────────────────────────────────────────────────────────

  private rowToWorkflow(row: Record<string, unknown>): WorkflowDefinition {
    return {
      id: row.id as string,
      name: row.name as string,
      steps: JSON.parse(row.steps as string),
      schedule: row.schedule ? JSON.parse(row.schedule as string) : undefined,
      enabled: row.enabled === 1,
      notification: row.notification ? JSON.parse(row.notification as string) : undefined,
      inputSchema: row.input_schema ? JSON.parse(row.input_schema as string) : undefined,
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string,
    };
  }

  private rowToExecution(row: Record<string, unknown>): WorkflowExecution {
    return {
      id: row.id as string,
      workflowId: row.workflow_id as string,
      status: row.status as WorkflowStatus,
      stepStatuses: JSON.parse(row.step_statuses as string),
      startTime: row.start_time as string | undefined,
      endTime: row.end_time as string | undefined,
      durationMs: row.duration_ms as number | undefined,
      inputParams: row.input_params ? JSON.parse(row.input_params as string) : undefined,
      createdAt: row.created_at as string,
    };
  }
}
