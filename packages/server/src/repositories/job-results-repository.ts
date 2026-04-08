import type Database from 'better-sqlite3';
import type { PluginResult } from '@job-scheduler/core';

export class JobResultsRepository {
  private stmts!: ReturnType<JobResultsRepository['prepareStatements']>;

  constructor(private db: Database.Database) {
    this.stmts = this.prepareStatements();
  }

  private prepareStatements() {
    return {
      insert: this.db.prepare(
        `INSERT INTO job_results (execution_id, job_id, job_name, plugin_name, row_index, data)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ),
      countByExecution: this.db.prepare(
        'SELECT COUNT(*) as count FROM job_results WHERE execution_id=?',
      ),
      findByExecution: this.db.prepare(
        'SELECT * FROM job_results WHERE execution_id=? ORDER BY row_index ASC LIMIT ? OFFSET ?',
      ),
      countByJob: this.db.prepare(
        `SELECT COUNT(*) as count FROM job_results WHERE execution_id=(
           SELECT execution_id FROM job_results WHERE job_id=? ORDER BY created_at DESC LIMIT 1
         )`,
      ),
      latestExecutionIdByJob: this.db.prepare(
        'SELECT execution_id FROM job_results WHERE job_id=? ORDER BY created_at DESC LIMIT 1',
      ),
      findByJobLatest: this.db.prepare(
        `SELECT * FROM job_results WHERE execution_id=(
           SELECT execution_id FROM job_results WHERE job_id=? ORDER BY created_at DESC LIMIT 1
         ) ORDER BY row_index ASC LIMIT ? OFFSET ?`,
      ),
      searchByExecution: this.db.prepare(
        `SELECT * FROM job_results WHERE execution_id=? AND data LIKE ? ORDER BY row_index ASC LIMIT ?`,
      ),
      searchByJob: this.db.prepare(
        `SELECT * FROM job_results WHERE job_id=? AND data LIKE ? ORDER BY row_index ASC LIMIT ?`,
      ),
      columnsForExecution: this.db.prepare(
        'SELECT data FROM job_results WHERE execution_id=? ORDER BY row_index ASC LIMIT 1',
      ),
      deleteByExecution: this.db.prepare(
        'DELETE FROM job_results WHERE execution_id=?',
      ),
      deleteOlderThan: this.db.prepare(
        "DELETE FROM job_results WHERE created_at < datetime('now', ?)",
      ),
    };
  }

  saveResults(
    executionId: string,
    jobId: string,
    jobName: string,
    pluginName: string,
    result: PluginResult,
  ): number {
    if (!result.data) return 0;

    const rows = result.data['rows'];
    let inserted = 0;

    if (Array.isArray(rows)) {
      let dataRows = rows as Record<string, unknown>[];
      if (dataRows.length > 10000) {
        console.warn(`Result has ${dataRows.length} rows — capping at 10000`);
        dataRows = dataRows.slice(0, 10000);
      }
      const insertMany = this.db.transaction((rowsToInsert: Record<string, unknown>[]) => {
        for (let i = 0; i < rowsToInsert.length; i++) {
          this.stmts.insert.run(
            executionId,
            jobId,
            jobName,
            pluginName,
            i,
            JSON.stringify(rowsToInsert[i]),
          );
          inserted++;
        }
      });
      insertMany(dataRows);
    } else {
      this.stmts.insert.run(
        executionId,
        jobId,
        jobName,
        pluginName,
        0,
        JSON.stringify(result.data),
      );
      inserted = 1;
    }

    return inserted;
  }

  getByExecutionId(
    executionId: string,
    limit: number = 25,
    offset: number = 0,
  ): { rows: Record<string, unknown>[]; total: number } {
    const countRow = this.stmts.countByExecution.get(executionId) as { count: number };
    const total = countRow.count;
    const dbRows = this.stmts.findByExecution.all(executionId, limit, offset) as Array<Record<string, unknown>>;
    const rows = dbRows.map((r) => JSON.parse(r.data as string) as Record<string, unknown>);
    return { rows, total };
  }

  getByJobId(
    jobId: string,
    limit: number = 25,
    offset: number = 0,
  ): { rows: Record<string, unknown>[]; total: number; executionId: string } {
    const execRow = this.stmts.latestExecutionIdByJob.get(jobId) as { execution_id: string } | undefined;
    const executionId = execRow?.execution_id ?? '';

    const countRow = this.stmts.countByJob.get(jobId) as { count: number };
    const total = countRow.count;
    const dbRows = this.stmts.findByJobLatest.all(jobId, limit, offset) as Array<Record<string, unknown>>;
    const rows = dbRows.map((r) => JSON.parse(r.data as string) as Record<string, unknown>);
    return { rows, total, executionId };
  }

  search(query: string, jobId?: string, limit: number = 100): Record<string, unknown>[] {
    const pattern = `%${query}%`;
    let dbRows: Array<Record<string, unknown>>;

    if (jobId) {
      dbRows = this.stmts.searchByJob.all(jobId, pattern, limit) as Array<Record<string, unknown>>;
    } else {
      // Search across all executions using a direct prepare (no cached stmt for open search)
      dbRows = this.db
        .prepare('SELECT * FROM job_results WHERE data LIKE ? ORDER BY row_index ASC LIMIT ?')
        .all(pattern, limit) as Array<Record<string, unknown>>;
    }

    return dbRows.map((r) => JSON.parse(r.data as string) as Record<string, unknown>);
  }

  getColumns(executionId: string): string[] {
    const row = this.stmts.columnsForExecution.get(executionId) as { data: string } | undefined;
    if (!row) return [];
    try {
      const parsed = JSON.parse(row.data);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return Object.keys(parsed);
      }
    } catch {
      // ignore
    }
    return [];
  }

  deleteByExecutionId(executionId: string): number {
    const result = this.stmts.deleteByExecution.run(executionId);
    return result.changes;
  }

  purgeOlderThan(days: number): number {
    const result = this.stmts.deleteOlderThan.run(`-${days} days`);
    return result.changes;
  }
}
