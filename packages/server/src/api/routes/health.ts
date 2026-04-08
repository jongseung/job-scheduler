import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import type { HealthStatus } from '@job-scheduler/core';
import type { JobRunner } from '../../runner/job-runner';
import fs from 'fs';

interface Deps {
  db: Database.Database;
  jobRunner: JobRunner;
  startTime: Date;
  dbPath: string;
}

export function registerHealthRoutes(app: FastifyInstance, deps: Deps): void {
  const { jobRunner, startTime, dbPath } = deps;

  app.get('/api/health', async (): Promise<HealthStatus> => {
    let dbSize = 0;
    let walSize = 0;
    try {
      if (fs.existsSync(dbPath)) dbSize = fs.statSync(dbPath).size;
      const walPath = dbPath + '-wal';
      if (fs.existsSync(walPath)) walSize = fs.statSync(walPath).size;
    } catch {
      // Ignore stat errors
    }

    const mem = process.memoryUsage();

    return {
      status: 'ok',
      uptime: Math.floor((Date.now() - startTime.getTime()) / 1000),
      workerPool: {
        size: jobRunner.poolSize,
        busy: jobRunner.busyCount,
        idle: jobRunner.idleCount,
        queueDepth: jobRunner.queueDepth,
      },
      database: {
        sizeBytes: dbSize,
        walSizeBytes: walSize,
      },
      memory: {
        rss: mem.rss,
        heapUsed: mem.heapUsed,
        heapTotal: mem.heapTotal,
      },
    };
  });
}
