import type Database from 'better-sqlite3';
import type { PluginResult } from '@job-scheduler/core';
import { MAX_INLINE_DATA_BYTES } from '@job-scheduler/core';
import path from 'path';
import fs from 'fs';

export class ExecutionDataRepository {
  private stmts!: ReturnType<ExecutionDataRepository['prepareStatements']>;

  constructor(
    private db: Database.Database,
    private dataDir: string,
  ) {
    const tempDir = path.join(dataDir, 'execution-data');
    if (!fs.existsSync(tempDir)) {
      fs.mkdirSync(tempDir, { recursive: true });
    }
  }

  private prepareStatements() {
    return {
      insert: this.db.prepare(
        'INSERT INTO execution_data (execution_id, step_id, data, file_path, size_bytes) VALUES (?, ?, ?, ?, ?)',
      ),
      findByExecution: this.db.prepare(
        'SELECT * FROM execution_data WHERE execution_id=? AND step_id=?',
      ),
      deleteByExecution: this.db.prepare('DELETE FROM execution_data WHERE execution_id=?'),
      deleteOlderThan: this.db.prepare(
        "DELETE FROM execution_data WHERE created_at < datetime('now', ?)",
      ),
    };
  }

  initialize(): void {
    this.stmts = this.prepareStatements();
  }

  saveResult(executionId: string, stepId: string, result: PluginResult): void {
    const dataJson = result.data ? JSON.stringify(result.data) : null;
    const sizeBytes = result.metadata.sizeBytes;

    if (dataJson && sizeBytes <= MAX_INLINE_DATA_BYTES) {
      // Small data: store inline in SQLite
      this.stmts.insert.run(executionId, stepId, dataJson, null, sizeBytes);
    } else if (result.filePath) {
      // Large data: store file reference
      this.stmts.insert.run(executionId, stepId, null, result.filePath, sizeBytes);
    } else if (dataJson) {
      // Data exceeds inline limit but no file path — write to temp file
      const filePath = path.join(this.dataDir, 'execution-data', `${executionId}-${stepId}.json`);
      fs.writeFileSync(filePath, dataJson, 'utf-8');
      this.stmts.insert.run(executionId, stepId, null, filePath, sizeBytes);
    }
  }

  getResult(executionId: string, stepId: string): PluginResult | undefined {
    const row = this.stmts.findByExecution.get(executionId, stepId) as Record<string, unknown> | undefined;
    if (!row) return undefined;

    if (row.data) {
      return {
        data: JSON.parse(row.data as string),
        metadata: { sizeBytes: row.size_bytes as number },
      };
    } else if (row.file_path) {
      return {
        filePath: row.file_path as string,
        metadata: { sizeBytes: row.size_bytes as number },
      };
    }
    return undefined;
  }

  cleanupExecution(executionId: string): void {
    // Get file paths before deleting rows
    const rows = this.db
      .prepare('SELECT file_path FROM execution_data WHERE execution_id=? AND file_path IS NOT NULL')
      .all(executionId) as Array<{ file_path: string }>;

    for (const row of rows) {
      try {
        if (fs.existsSync(row.file_path)) {
          fs.unlinkSync(row.file_path);
        }
      } catch {
        // Best effort cleanup
      }
    }

    this.stmts.deleteByExecution.run(executionId);
  }

  purgeOlderThan(days: number): number {
    const result = this.stmts.deleteOlderThan.run(`-${days} days`);
    return result.changes;
  }
}
