import Database from 'better-sqlite3';
import { JobRepository } from '../../repositories/job-repository';
import { DEFAULT_ERROR_POLICY } from '@job-scheduler/core';

function makeDb(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE jobs (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, plugin_name TEXT NOT NULL,
      parameters TEXT NOT NULL DEFAULT '{}', schedule TEXT,
      error_policy TEXT NOT NULL DEFAULT '{}', enabled INTEGER NOT NULL DEFAULT 1,
      save_results INTEGER NOT NULL DEFAULT 1, notification TEXT,
      tags TEXT NOT NULL DEFAULT '[]', job_group TEXT NOT NULL DEFAULT '',
      data_destination TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE job_executions (
      id TEXT PRIMARY KEY, job_id TEXT NOT NULL,
      workflow_execution_id TEXT, workflow_step_index INTEGER,
      status TEXT NOT NULL DEFAULT 'pending', progress REAL NOT NULL DEFAULT 0,
      progress_message TEXT, start_time TEXT, end_time TEXT,
      duration_ms INTEGER, result TEXT, error TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE execution_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, execution_id TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'info', message TEXT NOT NULL,
      timestamp TEXT NOT NULL DEFAULT (datetime('now')), data TEXT
    );
    CREATE TABLE job_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT, execution_id TEXT NOT NULL,
      job_id TEXT, job_name TEXT, plugin_name TEXT, data TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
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

describe('JobRepository - getJobStats', () => {
  let db: Database.Database;
  let repo: JobRepository;

  beforeEach(() => {
    db = makeDb();
    repo = new JobRepository(db);
  });
  afterEach(() => db.close());

  it('returns zeros for job with no executions', () => {
    const job = repo.createJob(BASE_JOB);
    const stats = repo.getJobStats(job.id);
    expect(stats.totalExecutions).toBe(0);
    expect(stats.successCount).toBe(0);
    expect(stats.failureCount).toBe(0);
    expect(stats.avgDurationMs).toBeNull();
  });

  it('counts statuses correctly', () => {
    const job = repo.createJob(BASE_JOB);

    const e1 = repo.createExecution(job.id);
    repo.updateExecution(e1.id, { status: 'completed', durationMs: 100 });

    const e2 = repo.createExecution(job.id);
    repo.updateExecution(e2.id, { status: 'completed', durationMs: 200 });

    const e3 = repo.createExecution(job.id);
    repo.updateExecution(e3.id, { status: 'failed', error: 'boom' });

    const e4 = repo.createExecution(job.id);
    repo.updateExecution(e4.id, { status: 'running' });

    const stats = repo.getJobStats(job.id);
    expect(stats.totalExecutions).toBe(4);
    expect(stats.successCount).toBe(2);
    expect(stats.failureCount).toBe(1);
    expect(stats.avgDurationMs).toBe(150); // (100 + 200) / 2
  });

  it('does not mix stats from different jobs', () => {
    const job1 = repo.createJob(BASE_JOB);
    const job2 = repo.createJob({ ...BASE_JOB, name: 'Other' });

    const e1 = repo.createExecution(job1.id);
    repo.updateExecution(e1.id, { status: 'completed' });
    const e2 = repo.createExecution(job2.id);
    repo.updateExecution(e2.id, { status: 'failed' });

    const stats1 = repo.getJobStats(job1.id);
    expect(stats1.totalExecutions).toBe(1);
    expect(stats1.successCount).toBe(1);
    expect(stats1.failureCount).toBe(0);

    const stats2 = repo.getJobStats(job2.id);
    expect(stats2.totalExecutions).toBe(1);
    expect(stats2.successCount).toBe(0);
    expect(stats2.failureCount).toBe(1);
  });
});

describe('JobRepository - getAllJobsWithLastRun', () => {
  let db: Database.Database;
  let repo: JobRepository;

  beforeEach(() => {
    db = makeDb();
    repo = new JobRepository(db);
  });
  afterEach(() => db.close());

  it('returns null lastRunAt for jobs with no executions', () => {
    repo.createJob(BASE_JOB);
    const jobs = repo.getAllJobsWithLastRun();
    expect(jobs).toHaveLength(1);
    expect(jobs[0].lastRunAt).toBeNull();
    expect(jobs[0].lastRunStatus).toBeNull();
  });

  it('returns last execution info', () => {
    const job = repo.createJob(BASE_JOB);
    const e1 = repo.createExecution(job.id);
    repo.updateExecution(e1.id, { status: 'completed', startTime: '2024-01-01T10:00:00Z' });

    const jobs = repo.getAllJobsWithLastRun();
    expect(jobs[0].lastRunAt).toBe('2024-01-01T10:00:00Z');
    expect(jobs[0].lastRunStatus).toBe('completed');
  });
});
