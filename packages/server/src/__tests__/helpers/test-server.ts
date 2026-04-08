import Fastify, { FastifyInstance } from 'fastify';
import Database from 'better-sqlite3';
import { JobRepository } from '../../repositories/job-repository';
import { JobResultsRepository } from '../../repositories/job-results-repository';
import { registerJobRoutes } from '../../api/routes/jobs';

function makeSchema(): string {
  return `
    CREATE TABLE IF NOT EXISTS jobs (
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
    CREATE TABLE IF NOT EXISTS job_executions (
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
    CREATE TABLE IF NOT EXISTS execution_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      execution_id TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'info',
      message TEXT NOT NULL,
      timestamp TEXT NOT NULL DEFAULT (datetime('now')),
      data TEXT
    );
    CREATE TABLE IF NOT EXISTS job_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      execution_id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      job_name TEXT NOT NULL,
      plugin_name TEXT NOT NULL,
      row_index INTEGER NOT NULL DEFAULT 0,
      data TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `;
}

export interface TestServer {
  app: FastifyInstance;
  db: Database.Database;
  repo: JobRepository;
  teardown: () => Promise<void>;
}

export async function buildTestServer(): Promise<TestServer> {
  const db = new Database(':memory:');
  db.exec(makeSchema());

  const repo = new JobRepository(db);

  // Minimal stubs for dependencies the job routes need
  const jobRunner = {
    executeJob: jest.fn().mockResolvedValue({ metadata: { sizeBytes: 0 } }),
    cancelJob: jest.fn(),
  } as unknown as import('../../runner/job-runner').JobRunner;

  const socketManager = {
    emitJobStatusChange: jest.fn(),
    emitJobProgress: jest.fn(),
  } as unknown as import('../../realtime/socket-manager').SocketManager;

  const scheduler = {
    addSchedule: jest.fn(),
    removeSchedule: jest.fn(),
  } as unknown as import('../../scheduler/scheduler-service').SchedulerService;

  const jobResultsRepo = new JobResultsRepository(db);

  const app = Fastify({ logger: false });

  const pluginRegistry = { get: jest.fn(), has: jest.fn(), getAll: jest.fn(), getAllMetadata: jest.fn(() => []) } as unknown as import('../../plugins/registry').PluginRegistry;
  registerJobRoutes(app, { jobRepo: repo, jobRunner, socketManager, scheduler, jobResultsRepo, notificationService: undefined as never, pluginRegistry, db });

  await app.ready();

  return {
    app,
    db,
    repo,
    teardown: async () => {
      await app.close();
      db.close();
    },
  };
}
