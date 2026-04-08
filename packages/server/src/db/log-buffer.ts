import type Database from 'better-sqlite3';
import type { ExecutionLogEntry } from '@job-scheduler/core';

interface BufferedLog {
  executionId: string;
  level: string;
  message: string;
  timestamp: string;
  data?: string;
}

/**
 * Buffers execution log writes to prevent synchronous SQLite writes
 * from blocking the event loop under concurrent load.
 *
 * Flushes on interval (100ms) or batch size (50 entries), whichever comes first.
 */
export class LogBuffer {
  private buffer: BufferedLog[] = [];
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private insertStmt: Database.Statement | null = null;

  constructor(
    private db: Database.Database,
    private flushIntervalMs: number = 100,
    private maxBatchSize: number = 50,
  ) {}

  start(): void {
    this.insertStmt = this.db.prepare(
      'INSERT INTO execution_logs (execution_id, level, message, timestamp, data) VALUES (?, ?, ?, ?, ?)',
    );

    this.flushTimer = setInterval(() => {
      this.flush();
    }, this.flushIntervalMs);
  }

  append(entry: ExecutionLogEntry): void {
    this.buffer.push({
      executionId: entry.executionId,
      level: entry.level,
      message: entry.message,
      timestamp: entry.timestamp,
      data: entry.data ? JSON.stringify(entry.data) : undefined,
    });

    if (this.buffer.length >= this.maxBatchSize) {
      this.flush();
    }
  }

  flush(): void {
    if (this.buffer.length === 0 || !this.insertStmt) return;

    const batch = this.buffer.splice(0);

    const insertMany = this.db.transaction((logs: BufferedLog[]) => {
      for (const log of logs) {
        this.insertStmt!.run(
          log.executionId,
          log.level,
          log.message,
          log.timestamp,
          log.data ?? null,
        );
      }
    });

    try {
      insertMany(batch);
    } catch (err) {
      // On failure, put logs back for retry on next flush
      this.buffer.unshift(...batch);
      console.error('LogBuffer flush failed:', err);
    }
  }

  stop(): void {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    this.flush(); // Final flush
  }

  get pendingCount(): number {
    return this.buffer.length;
  }
}
