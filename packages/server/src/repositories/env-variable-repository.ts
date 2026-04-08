import type Database from 'better-sqlite3';
import type { EnvironmentVariable } from '@job-scheduler/core';

export class EnvVariableRepository {
  private stmts!: ReturnType<EnvVariableRepository['prepareStatements']>;

  constructor(private db: Database.Database) {
    this.stmts = this.prepareStatements();
  }

  private prepareStatements() {
    return {
      upsert: this.db.prepare(
        `INSERT INTO env_variables (key, value, is_secret, updated_at)
         VALUES (?, ?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value=excluded.value, is_secret=excluded.is_secret, updated_at=datetime('now')`,
      ),
      findAll: this.db.prepare('SELECT * FROM env_variables ORDER BY key ASC'),
      findByKey: this.db.prepare('SELECT * FROM env_variables WHERE key=?'),
      delete: this.db.prepare('DELETE FROM env_variables WHERE key=?'),
    };
  }

  upsert(key: string, value: string, isSecret: boolean): EnvironmentVariable {
    this.stmts.upsert.run(key, value, isSecret ? 1 : 0);
    return this.getByKey(key)!;
  }

  getAll(): EnvironmentVariable[] {
    const rows = this.stmts.findAll.all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToVar(r));
  }

  getByKey(key: string): EnvironmentVariable | undefined {
    const row = this.stmts.findByKey.get(key) as Record<string, unknown> | undefined;
    return row ? this.rowToVar(row) : undefined;
  }

  delete(key: string): boolean {
    const result = this.stmts.delete.run(key);
    return result.changes > 0;
  }

  /** Returns a plain key→value map of all non-secret AND secret variables (for execution injection). */
  getAllAsMap(): Record<string, string> {
    const rows = this.stmts.findAll.all() as Array<Record<string, unknown>>;
    const map: Record<string, string> = {};
    for (const row of rows) {
      map[row.key as string] = row.value as string;
    }
    return map;
  }

  private rowToVar(row: Record<string, unknown>): EnvironmentVariable {
    return {
      key: row.key as string,
      value: row.value as string,
      isSecret: row.is_secret === 1,
    };
  }
}
