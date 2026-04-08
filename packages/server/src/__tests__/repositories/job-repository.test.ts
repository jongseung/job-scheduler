import Database from 'better-sqlite3';
import { JobRepository } from '../../repositories/job-repository';
import { DEFAULT_ERROR_POLICY } from '@job-scheduler/core';

function makeDb(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE jobs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      plugin_name TEXT NOT NULL,
      parameters TEXT NOT NULL DEFAULT '{}',
      schedule TEXT,
      error_policy TEXT NOT NULL DEFAULT '{}',
      enabled INTEGER NOT NULL DEFAULT 1,
      save_results INTEGER NOT NULL DEFAULT 1,
      notification TEXT,
      tags TEXT NOT NULL DEFAULT '[]',
      job_group TEXT NOT NULL DEFAULT '',
      data_destination TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE job_executions (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      workflow_execution_id TEXT,
      workflow_step_index INTEGER,
      status TEXT NOT NULL DEFAULT 'pending',
      progress REAL NOT NULL DEFAULT 0,
      progress_message TEXT,
      start_time TEXT,
      end_time TEXT,
      duration_ms INTEGER,
      result TEXT,
      error TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE execution_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      execution_id TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'info',
      message TEXT NOT NULL,
      timestamp TEXT NOT NULL DEFAULT (datetime('now')),
      data TEXT
    );
  `);
  return db;
}

const BASE_JOB = {
  name: 'Test Job',
  pluginName: 'test-plugin',
  parameters: { foo: 'bar' },
  errorPolicy: DEFAULT_ERROR_POLICY,
  enabled: true,
  saveResults: true,
} as const;

describe('JobRepository', () => {
  let db: Database.Database;
  let repo: JobRepository;

  beforeEach(() => {
    db = makeDb();
    repo = new JobRepository(db);
  });

  afterEach(() => {
    db.close();
  });

  // ─── Jobs ────────────────────────────────────────────────────────────────

  it('createJob + getJob round-trip', () => {
    const job = repo.createJob(BASE_JOB);
    expect(job.id).toBeDefined();
    expect(job.name).toBe('Test Job');
    expect(job.pluginName).toBe('test-plugin');
    expect(job.parameters).toEqual({ foo: 'bar' });
    expect(job.enabled).toBe(true);

    const fetched = repo.getJob(job.id);
    expect(fetched).toEqual(job);
  });

  it('getJob returns undefined for unknown id', () => {
    expect(repo.getJob('nonexistent')).toBeUndefined();
  });

  it('getAllJobs returns all created jobs', () => {
    repo.createJob(BASE_JOB);
    repo.createJob({ ...BASE_JOB, name: 'Second Job' });
    const all = repo.getAllJobs();
    expect(all).toHaveLength(2);
  });

  it('updateJob changes fields', () => {
    const job = repo.createJob(BASE_JOB);
    const updated = repo.updateJob(job.id, { name: 'Updated Name', enabled: false });
    expect(updated).toBeDefined();
    expect(updated!.name).toBe('Updated Name');
    expect(updated!.enabled).toBe(false);
    expect(updated!.pluginName).toBe('test-plugin'); // unchanged
  });

  it('updateJob returns undefined for unknown id', () => {
    expect(repo.updateJob('ghost', { name: 'x' })).toBeUndefined();
  });

  it('deleteJob removes the job', () => {
    const job = repo.createJob(BASE_JOB);
    const deleted = repo.deleteJob(job.id);
    expect(deleted).toBe(true);
    expect(repo.getJob(job.id)).toBeUndefined();
  });

  it('deleteJob returns false for unknown id', () => {
    expect(repo.deleteJob('ghost')).toBe(false);
  });

  // ─── Executions ──────────────────────────────────────────────────────────

  it('createExecution + getExecution round-trip', () => {
    const job = repo.createJob(BASE_JOB);
    const exec = repo.createExecution(job.id);
    expect(exec.id).toBeDefined();
    expect(exec.jobId).toBe(job.id);
    expect(exec.status).toBe('pending');
    expect(exec.progress).toBe(0);

    const fetched = repo.getExecution(exec.id);
    expect(fetched).toEqual(exec);
  });

  it('updateExecution changes status', () => {
    const job = repo.createJob(BASE_JOB);
    const exec = repo.createExecution(job.id);
    const updated = repo.updateExecution(exec.id, {
      status: 'running',
      startTime: new Date().toISOString(),
    });
    expect(updated!.status).toBe('running');
    expect(updated!.startTime).toBeDefined();
  });

  it('updateExecution returns undefined for unknown id', () => {
    expect(repo.updateExecution('ghost', { status: 'failed' })).toBeUndefined();
  });

  it('getExecutionsByJobId returns executions for correct job', () => {
    const job1 = repo.createJob(BASE_JOB);
    const job2 = repo.createJob({ ...BASE_JOB, name: 'Job 2' });
    repo.createExecution(job1.id);
    repo.createExecution(job1.id);
    repo.createExecution(job2.id);

    const execsForJob1 = repo.getExecutionsByJobId(job1.id);
    expect(execsForJob1).toHaveLength(2);
    expect(execsForJob1.every((e) => e.jobId === job1.id)).toBe(true);
  });

  it('countExecutions returns total count', () => {
    const job = repo.createJob(BASE_JOB);
    repo.createExecution(job.id);
    repo.createExecution(job.id);
    repo.createExecution(job.id);
    expect(repo.countExecutions()).toBe(3);
  });

  it('countExecutionsByJobId returns count for specific job', () => {
    const job1 = repo.createJob(BASE_JOB);
    const job2 = repo.createJob({ ...BASE_JOB, name: 'Job 2' });
    repo.createExecution(job1.id);
    repo.createExecution(job1.id);
    repo.createExecution(job2.id);

    expect(repo.countExecutionsByJobId(job1.id)).toBe(2);
    expect(repo.countExecutionsByJobId(job2.id)).toBe(1);
  });

  it('createExecution with workflowExecutionId stores correctly', () => {
    const job = repo.createJob(BASE_JOB);
    const exec = repo.createExecution(job.id, 'wf-exec-123', 2);
    expect(exec.workflowExecutionId).toBe('wf-exec-123');
    expect(exec.workflowStepIndex).toBe(2);
  });
});
