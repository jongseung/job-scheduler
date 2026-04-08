import type Database from 'better-sqlite3';
import { v4 as uuid } from 'uuid';
import type { JobDefinition, JobExecution, JobStatus } from '@job-scheduler/core';

export class JobRepository {
  private stmts!: ReturnType<JobRepository['prepareStatements']>;

  constructor(private db: Database.Database) {
    this.stmts = this.prepareStatements();
  }

  private prepareStatements() {
    return {
      insert: this.db.prepare(
        `INSERT INTO jobs (id, name, plugin_name, parameters, schedule, error_policy, enabled, save_results, notification, tags, job_group, data_destination)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ),
      update: this.db.prepare(
        `UPDATE jobs SET name=?, plugin_name=?, parameters=?, schedule=?, error_policy=?, enabled=?, save_results=?, notification=?, tags=?, job_group=?, data_destination=?, updated_at=datetime('now')
         WHERE id=?`,
      ),
      findById: this.db.prepare('SELECT * FROM jobs WHERE id=?'),
      findAll: this.db.prepare('SELECT * FROM jobs ORDER BY created_at DESC'),
      findEnabled: this.db.prepare('SELECT * FROM jobs WHERE enabled=1'),
      findScheduled: this.db.prepare('SELECT * FROM jobs WHERE enabled=1 AND schedule IS NOT NULL'),
      delete: this.db.prepare('DELETE FROM jobs WHERE id=?'),

      insertExecution: this.db.prepare(
        `INSERT INTO job_executions (id, job_id, workflow_execution_id, workflow_step_index, status)
         VALUES (?, ?, ?, ?, ?)`,
      ),
      updateExecution: this.db.prepare(
        `UPDATE job_executions SET status=?, progress=?, progress_message=?, start_time=?, end_time=?, duration_ms=?, result=?, error=?
         WHERE id=?`,
      ),
      findExecutionById: this.db.prepare('SELECT * FROM job_executions WHERE id=?'),
      findExecutionsByJobId: this.db.prepare(
        'SELECT * FROM job_executions WHERE job_id=? ORDER BY created_at DESC LIMIT ?',
      ),
      findRecentExecutions: this.db.prepare(
        'SELECT * FROM job_executions ORDER BY created_at DESC LIMIT ? OFFSET ?',
      ),
      countExecutions: this.db.prepare('SELECT COUNT(*) as count FROM job_executions'),
      countExecutionsByJobId: this.db.prepare('SELECT COUNT(*) as count FROM job_executions WHERE job_id=?'),
      findLastExecutionByJobId: this.db.prepare(
        'SELECT * FROM job_executions WHERE job_id=? ORDER BY created_at DESC LIMIT 1',
      ),
      findLogsByExecutionId: this.db.prepare(
        'SELECT * FROM execution_logs WHERE execution_id=? ORDER BY timestamp ASC',
      ),
    };
  }

  // ─── Jobs ───────────────────────────────────────────────────────────────

  createJob(job: Omit<JobDefinition, 'id' | 'createdAt' | 'updatedAt'>): JobDefinition {
    const id = uuid();
    this.stmts.insert.run(
      id,
      job.name,
      job.pluginName,
      JSON.stringify(job.parameters),
      job.schedule ? JSON.stringify(job.schedule) : null,
      JSON.stringify(job.errorPolicy),
      job.enabled ? 1 : 0,
      job.saveResults !== false ? 1 : 0,
      job.notification ? JSON.stringify(job.notification) : null,
      JSON.stringify(job.tags ?? []),
      job.group ?? '',
      job.dataDestination ? JSON.stringify(job.dataDestination) : null,
    );
    return this.getJob(id)!;
  }

  getJob(id: string): JobDefinition | undefined {
    const row = this.stmts.findById.get(id) as Record<string, unknown> | undefined;
    return row ? this.rowToJob(row) : undefined;
  }

  getAllJobs(): JobDefinition[] {
    const rows = this.stmts.findAll.all() as Record<string, unknown>[];
    return rows.map((r) => this.rowToJob(r));
  }

  getAllJobsWithLastRun(): Array<JobDefinition & { lastRunAt: string | null; lastRunStatus: string | null }> {
    const rows = this.db.prepare(`
      SELECT j.*, e.start_time AS last_run_at, e.status AS last_run_status
      FROM jobs j
      LEFT JOIN (
        SELECT job_id, start_time, status,
               ROW_NUMBER() OVER (PARTITION BY job_id ORDER BY created_at DESC) AS rn
        FROM job_executions
      ) e ON e.job_id = j.id AND e.rn = 1
      ORDER BY j.created_at DESC
    `).all() as Record<string, unknown>[];
    return rows.map((r) => ({
      ...this.rowToJob(r),
      lastRunAt: (r.last_run_at as string) ?? null,
      lastRunStatus: (r.last_run_status as string) ?? null,
    }));
  }

  getEnabledJobs(): JobDefinition[] {
    const rows = this.stmts.findEnabled.all() as Record<string, unknown>[];
    return rows.map((r) => this.rowToJob(r));
  }

  getScheduledJobs(): JobDefinition[] {
    const rows = this.stmts.findScheduled.all() as Record<string, unknown>[];
    return rows.map((r) => this.rowToJob(r));
  }

  updateJob(id: string, updates: Partial<Omit<JobDefinition, 'id' | 'createdAt' | 'updatedAt'>>): JobDefinition | undefined {
    const existing = this.getJob(id);
    if (!existing) return undefined;

    const merged = { ...existing, ...updates };
    this.stmts.update.run(
      merged.name,
      merged.pluginName,
      JSON.stringify(merged.parameters),
      merged.schedule ? JSON.stringify(merged.schedule) : null,
      JSON.stringify(merged.errorPolicy),
      merged.enabled ? 1 : 0,
      merged.saveResults !== false ? 1 : 0,
      merged.notification ? JSON.stringify(merged.notification) : null,
      JSON.stringify(merged.tags ?? []),
      merged.group ?? '',
      merged.dataDestination ? JSON.stringify(merged.dataDestination) : null,
      id,
    );
    return this.getJob(id);
  }

  deleteJob(id: string): boolean {
    const result = this.stmts.delete.run(id);
    return result.changes > 0;
  }

  findByTag(tag: string): JobDefinition[] {
    // SQLite JSON array contains check via LIKE
    const rows = this.db
      .prepare(`SELECT * FROM jobs WHERE tags LIKE ? ORDER BY created_at DESC`)
      .all(`%${tag}%`) as Record<string, unknown>[];
    return rows
      .map((r) => this.rowToJob(r))
      .filter((j) => (j.tags ?? []).includes(tag));
  }

  findByGroup(group: string): JobDefinition[] {
    const rows = this.db
      .prepare('SELECT * FROM jobs WHERE job_group=? ORDER BY created_at DESC')
      .all(group) as Record<string, unknown>[];
    return rows.map((r) => this.rowToJob(r));
  }

  findBySearch(search: string): JobDefinition[] {
    const pattern = `%${search}%`;
    const rows = this.db
      .prepare('SELECT * FROM jobs WHERE name LIKE ? OR plugin_name LIKE ? ORDER BY created_at DESC')
      .all(pattern, pattern) as Record<string, unknown>[];
    return rows.map((r) => this.rowToJob(r));
  }

  getAllTags(): string[] {
    const rows = this.db.prepare('SELECT tags FROM jobs').all() as Array<{ tags: string }>;
    const tagSet = new Set<string>();
    for (const row of rows) {
      try {
        const tags: string[] = JSON.parse(row.tags || '[]');
        for (const t of tags) tagSet.add(t);
      } catch {
        // ignore malformed
      }
    }
    return Array.from(tagSet).sort();
  }

  getAllGroups(): string[] {
    const rows = this.db
      .prepare("SELECT DISTINCT job_group FROM jobs WHERE job_group != '' ORDER BY job_group")
      .all() as Array<{ job_group: string }>;
    return rows.map((r) => r.job_group);
  }

  // ─── Executions ─────────────────────────────────────────────────────────

  createExecution(
    jobId: string,
    workflowExecutionId?: string,
    workflowStepIndex?: number,
  ): JobExecution {
    const id = uuid();
    this.stmts.insertExecution.run(id, jobId, workflowExecutionId ?? null, workflowStepIndex ?? null, 'pending');
    return this.getExecution(id)!;
  }

  getExecution(id: string): JobExecution | undefined {
    const row = this.stmts.findExecutionById.get(id) as Record<string, unknown> | undefined;
    return row ? this.rowToExecution(row) : undefined;
  }

  getExecutionsByJobId(jobId: string, limit: number = 100): JobExecution[] {
    const rows = this.stmts.findExecutionsByJobId.all(jobId, limit) as Record<string, unknown>[];
    return rows.map((r) => this.rowToExecution(r));
  }

  getRecentExecutions(limit: number = 100, offset: number = 0): JobExecution[] {
    const rows = this.stmts.findRecentExecutions.all(limit, offset) as Record<string, unknown>[];
    return rows.map((r) => this.rowToExecution(r));
  }

  countExecutions(): number {
    const row = this.stmts.countExecutions.get() as { count: number };
    return row.count;
  }

  countExecutionsByJobId(jobId: string): number {
    const row = this.stmts.countExecutionsByJobId.get(jobId) as { count: number };
    return row.count;
  }

  getLastExecutionByJobId(jobId: string): JobExecution | undefined {
    const row = this.stmts.findLastExecutionByJobId.get(jobId) as Record<string, unknown> | undefined;
    return row ? this.rowToExecution(row) : undefined;
  }

  getJobStats(jobId: string): {
    totalExecutions: number;
    successCount: number;
    failureCount: number;
    avgDurationMs: number | null;
  } {
    const row = this.db.prepare(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS success_count,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failure_count,
        AVG(CASE WHEN duration_ms IS NOT NULL THEN duration_ms END) AS avg_duration
      FROM job_executions
      WHERE job_id = ?
    `).get(jobId) as { total: number; success_count: number; failure_count: number; avg_duration: number | null };
    return {
      totalExecutions: row.total ?? 0,
      successCount: row.success_count ?? 0,
      failureCount: row.failure_count ?? 0,
      avgDurationMs: row.avg_duration != null ? Math.round(row.avg_duration) : null,
    };
  }

  getLogsByExecutionId(executionId: string): Array<{ id: number; executionId: string; level: string; message: string; timestamp: string; data: unknown }> {
    const rows = this.stmts.findLogsByExecutionId.all(executionId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id as number,
      executionId: r.execution_id as string,
      level: r.level as string,
      message: r.message as string,
      timestamp: r.timestamp as string,
      data: r.data ? JSON.parse(r.data as string) : undefined,
    }));
  }

  updateExecution(
    id: string,
    updates: Partial<Pick<JobExecution, 'status' | 'progress' | 'progressMessage' | 'startTime' | 'endTime' | 'durationMs' | 'result' | 'error'>>,
  ): JobExecution | undefined {
    const existing = this.getExecution(id);
    if (!existing) return undefined;

    const merged = { ...existing, ...updates };
    this.stmts.updateExecution.run(
      merged.status,
      merged.progress,
      merged.progressMessage ?? null,
      merged.startTime ?? null,
      merged.endTime ?? null,
      merged.durationMs ?? null,
      merged.result ? JSON.stringify(merged.result) : null,
      merged.error ?? null,
      id,
    );
    return this.getExecution(id);
  }

  // ─── Row Mappers ──────────────────────────────────────────────────────────

  private rowToJob(row: Record<string, unknown>): JobDefinition {
    return {
      id: row.id as string,
      name: row.name as string,
      pluginName: row.plugin_name as string,
      parameters: JSON.parse(row.parameters as string),
      schedule: row.schedule ? JSON.parse(row.schedule as string) : undefined,
      errorPolicy: JSON.parse(row.error_policy as string),
      enabled: row.enabled === 1,
      saveResults: row.save_results !== 0,
      notification: row.notification ? JSON.parse(row.notification as string) : undefined,
      tags: row.tags ? JSON.parse(row.tags as string) : [],
      group: (row.job_group as string) || undefined,
      dataDestination: row.data_destination ? JSON.parse(row.data_destination as string) : undefined,
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string,
    };
  }

  private rowToExecution(row: Record<string, unknown>): JobExecution {
    return {
      id: row.id as string,
      jobId: row.job_id as string,
      workflowExecutionId: row.workflow_execution_id as string | undefined,
      workflowStepIndex: row.workflow_step_index as number | undefined,
      status: row.status as JobStatus,
      progress: row.progress as number,
      progressMessage: row.progress_message as string | undefined,
      startTime: row.start_time as string | undefined,
      endTime: row.end_time as string | undefined,
      durationMs: row.duration_ms as number | undefined,
      result: row.result ? JSON.parse(row.result as string) : undefined,
      error: row.error as string | undefined,
      createdAt: row.created_at as string,
    };
  }
}
