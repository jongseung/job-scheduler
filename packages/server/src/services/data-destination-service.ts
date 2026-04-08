import type { DataDestination, DestinationDbType, PluginResult } from '@job-scheduler/core';

interface ColumnDef {
  name: string;
  type: string;
  sourceField: string;
}

export class DataDestinationService {
  async writeResults(
    destination: DataDestination,
    result: PluginResult,
    _jobName: string,
  ): Promise<{ rowsWritten: number; tableCreated: boolean }> {
    const rows = this.extractRows(result);
    if (rows.length === 0) return { rowsWritten: 0, tableCreated: false };

    const columns = this.inferColumns(rows, destination);

    switch (destination.dbType) {
      case 'mysql':
        return this.writeMySQL(destination, rows, columns);
      case 'mssql':
        return this.writeMSSQL(destination, rows, columns);
      case 'postgresql':
        return this.writePostgreSQL(destination, rows, columns);
      case 'sqlite':
        return this.writeSQLite(destination, rows, columns);
    }
  }

  async testWrite(
    destination: DataDestination,
    sampleRows: Record<string, unknown>[],
  ): Promise<{ success: boolean; error?: string; tableCreated: boolean; columnsMatched: boolean }> {
    if (sampleRows.length === 0) {
      return { success: true, tableCreated: false, columnsMatched: true };
    }
    const columns = this.inferColumns(sampleRows, destination);
    try {
      switch (destination.dbType) {
        case 'mysql': {
          const mysql = require('mysql2/promise');
          const conn = await mysql.createConnection(destination.connectionString);
          try {
            await conn.beginTransaction();
            const [tables] = await conn.query(`SHOW TABLES LIKE ?`, [destination.tableName]);
            const tableExists = (tables as unknown[]).length > 0;
            let tableCreated = false;
            if (!tableExists && destination.autoCreateTable) {
              const colDefs = columns.map((c) => `\`${c.name}\` ${c.type}`).join(', ');
              await conn.query(`CREATE TABLE \`${destination.tableName}\` (id INT AUTO_INCREMENT PRIMARY KEY, ${colDefs})`);
              tableCreated = true;
            } else if (!tableExists) {
              throw new Error(`Table "${destination.tableName}" does not exist and autoCreateTable is disabled`);
            }
            const dataCols = columns.filter((c) => c.sourceField !== '__auto_timestamp__');
            const colNames = dataCols.map((c) => `\`${c.name}\``).join(', ');
            const placeholders = dataCols.map(() => '?').join(', ');
            const values = dataCols.map((c) => sampleRows[0][c.sourceField] ?? null);
            await conn.query(`INSERT INTO \`${destination.tableName}\` (${colNames}) VALUES (${placeholders})`, values);
            await conn.rollback();
            return { success: true, tableCreated, columnsMatched: true };
          } finally {
            await conn.end();
          }
        }
        case 'mssql': {
          const mssql = require('mssql');
          const pool = await mssql.connect(destination.connectionString);
          try {
            const tx = pool.transaction();
            await tx.begin();
            try {
              const tableCheckResult = await tx.request().query(
                `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = '${destination.tableName}'`,
              );
              const tableExists = tableCheckResult.recordset.length > 0;
              let tableCreated = false;
              if (!tableExists && destination.autoCreateTable) {
                const colDefs = columns.map((c) => `[${c.name}] ${c.type}`).join(', ');
                await tx.request().query(`CREATE TABLE [${destination.tableName}] (id INT IDENTITY(1,1) PRIMARY KEY, ${colDefs})`);
                tableCreated = true;
              } else if (!tableExists) {
                throw new Error(`Table "${destination.tableName}" does not exist and autoCreateTable is disabled`);
              }
              const dataCols = columns.filter((c) => c.sourceField !== '__auto_timestamp__');
              const colNames = dataCols.map((c) => `[${c.name}]`).join(', ');
              const request = tx.request();
              const paramPlaceholders = dataCols.map((c, idx) => {
                request.input(`p${idx}`, sampleRows[0][c.sourceField] ?? null);
                return `@p${idx}`;
              }).join(', ');
              await request.query(`INSERT INTO [${destination.tableName}] (${colNames}) VALUES (${paramPlaceholders})`);
              await tx.rollback();
              return { success: true, tableCreated, columnsMatched: true };
            } catch (err) {
              await tx.rollback();
              throw err;
            }
          } finally {
            await pool.close();
          }
        }
        case 'postgresql': {
          const { Client } = require('pg');
          const client = new Client({ connectionString: destination.connectionString });
          await client.connect();
          try {
            await client.query('BEGIN');
            const tableCheckResult = await client.query(
              `SELECT table_name FROM information_schema.tables WHERE table_name = $1`,
              [destination.tableName],
            );
            const tableExists = tableCheckResult.rows.length > 0;
            let tableCreated = false;
            if (!tableExists && destination.autoCreateTable) {
              const colDefs = columns.map((c) => `"${c.name}" ${c.type}`).join(', ');
              await client.query(`CREATE TABLE "${destination.tableName}" (id SERIAL PRIMARY KEY, ${colDefs})`);
              tableCreated = true;
            } else if (!tableExists) {
              throw new Error(`Table "${destination.tableName}" does not exist and autoCreateTable is disabled`);
            }
            const dataCols = columns.filter((c) => c.sourceField !== '__auto_timestamp__');
            const colNames = dataCols.map((c) => `"${c.name}"`).join(', ');
            const values = dataCols.map((c) => sampleRows[0][c.sourceField] ?? null);
            const placeholders = values.map((_, idx) => `$${idx + 1}`).join(', ');
            await client.query(`INSERT INTO "${destination.tableName}" (${colNames}) VALUES (${placeholders})`, values);
            await client.query('ROLLBACK');
            return { success: true, tableCreated, columnsMatched: true };
          } finally {
            await client.end();
          }
        }
        case 'sqlite': {
          const Database = require('better-sqlite3');
          const db = new Database(destination.connectionString);
          try {
            const existingRow = db
              .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`)
              .get(destination.tableName);
            const tableExists = !!existingRow;
            let tableCreated = false;
            if (!tableExists && destination.autoCreateTable) {
              const colDefs = columns.map((c) => `\`${c.name}\` ${c.type}`).join(', ');
              db.prepare(`CREATE TABLE \`${destination.tableName}\` (id INTEGER PRIMARY KEY AUTOINCREMENT, ${colDefs})`).run();
              tableCreated = true;
            } else if (!tableExists) {
              throw new Error(`Table "${destination.tableName}" does not exist and autoCreateTable is disabled`);
            }
            const dataCols = columns.filter((c) => c.sourceField !== '__auto_timestamp__');
            const colNames = dataCols.map((c) => `\`${c.name}\``).join(', ');
            const placeholders = dataCols.map(() => '?').join(', ');
            const values = dataCols.map((c) => sampleRows[0][c.sourceField] ?? null);
            const testInsert = db.transaction(() => {
              db.prepare(`INSERT INTO \`${destination.tableName}\` (${colNames}) VALUES (${placeholders})`).run(...values);
            });
            // SQLite doesn't support rollback of DDL, so we just verify the insert works
            testInsert();
            // Clean up the test row
            db.prepare(`DELETE FROM \`${destination.tableName}\` WHERE rowid = (SELECT MAX(rowid) FROM \`${destination.tableName}\`)`).run();
            return { success: true, tableCreated, columnsMatched: true };
          } finally {
            db.close();
          }
        }
      }
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        tableCreated: false,
        columnsMatched: false,
      };
    }
  }

  async validateDestination(
    destination: DataDestination,
    sampleData?: Record<string, unknown>[],
  ): Promise<{
    tableExists: boolean;
    schemaValid: boolean;
    errors: string[];
    existingColumns?: string[];
    suggestedColumns?: Array<{ name: string; type: string }>;
  }> {
    const errors: string[] = [];
    let tableExists = false;
    let schemaValid = false;
    let existingColumns: string[] | undefined;
    let suggestedColumns: Array<{ name: string; type: string }> | undefined;

    if (sampleData && sampleData.length > 0) {
      const cols = this.inferColumns(sampleData, destination);
      suggestedColumns = cols.map((c) => ({ name: c.name, type: c.type }));
    }

    try {
      switch (destination.dbType) {
        case 'mysql': {
          const mysql = require('mysql2/promise');
          const conn = await mysql.createConnection(destination.connectionString);
          try {
            const [tables] = await conn.query(`SHOW TABLES LIKE ?`, [destination.tableName]);
            tableExists = (tables as unknown[]).length > 0;
            if (tableExists) {
              const [cols] = await conn.query(`SHOW COLUMNS FROM \`${destination.tableName}\``);
              existingColumns = (cols as Array<{ Field: string }>).map((c) => c.Field);
              schemaValid = this.validateColumns(existingColumns ?? [], suggestedColumns ?? []);
            } else {
              schemaValid = destination.autoCreateTable;
            }
          } finally {
            await conn.end();
          }
          break;
        }
        case 'mssql': {
          const mssql = require('mssql');
          const pool = await mssql.connect(destination.connectionString);
          try {
            const result = await pool.request().query(
              `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = '${destination.tableName}'`,
            );
            tableExists = result.recordset.length > 0;
            if (tableExists) {
              const colResult = await pool.request().query(
                `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = '${destination.tableName}'`,
              );
              existingColumns = colResult.recordset.map((r: { COLUMN_NAME: string }) => r.COLUMN_NAME) as string[];
              schemaValid = this.validateColumns(existingColumns ?? [], suggestedColumns ?? []);
            } else {
              schemaValid = destination.autoCreateTable;
            }
          } finally {
            await pool.close();
          }
          break;
        }
        case 'postgresql': {
          const { Client } = require('pg');
          const client = new Client({ connectionString: destination.connectionString });
          await client.connect();
          try {
            const res = await client.query(
              `SELECT table_name FROM information_schema.tables WHERE table_name = $1`,
              [destination.tableName],
            );
            tableExists = res.rows.length > 0;
            if (tableExists) {
              const colRes = await client.query(
                `SELECT column_name FROM information_schema.columns WHERE table_name = $1`,
                [destination.tableName],
              );
              existingColumns = colRes.rows.map((r: { column_name: string }) => r.column_name);
              schemaValid = this.validateColumns(existingColumns ?? [], suggestedColumns ?? []);
            } else {
              schemaValid = destination.autoCreateTable;
            }
          } finally {
            await client.end();
          }
          break;
        }
        case 'sqlite': {
          const Database = require('better-sqlite3');
          const db = new Database(destination.connectionString);
          try {
            const row = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`).get(destination.tableName);
            tableExists = !!row;
            if (tableExists) {
              const cols = db.prepare(`PRAGMA table_info(\`${destination.tableName}\`)`).all() as Array<{ name: string }>;
              existingColumns = cols.map((c) => c.name);
              schemaValid = this.validateColumns(existingColumns ?? [], suggestedColumns ?? []);
            } else {
              schemaValid = destination.autoCreateTable;
            }
          } finally {
            db.close();
          }
          break;
        }
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }

    return { tableExists, schemaValid, errors, existingColumns, suggestedColumns };
  }

  private validateColumns(existing: string[], suggested: Array<{ name: string; type: string }>): boolean {
    if (suggested.length === 0) return true;
    const existingSet = new Set(existing.map((c) => c.toLowerCase()));
    return suggested.every((s) => existingSet.has(s.name.toLowerCase()));
  }

  private extractRows(result: PluginResult): Record<string, unknown>[] {
    if (!result.data) return [];
    if (Array.isArray(result.data['rows'])) return result.data['rows'] as Record<string, unknown>[];
    return [result.data];
  }

  inferColumns(rows: Record<string, unknown>[], dest: DataDestination): ColumnDef[] {
    const firstRow = rows[0];
    if (!firstRow) return [];

    const columns: ColumnDef[] = [];

    for (const [key, val] of Object.entries(firstRow)) {
      const dbColumn = dest.columnMapping?.[key] ?? key;
      const sqlType = this.inferSqlType(val, dest.dbType);
      columns.push({ name: dbColumn, type: sqlType, sourceField: key });
    }

    if (dest.addTimestamp) {
      columns.push({
        name: 'created_at',
        type: dest.dbType === 'postgresql' ? 'TIMESTAMP DEFAULT NOW()' : 'DATETIME DEFAULT CURRENT_TIMESTAMP',
        sourceField: '__auto_timestamp__',
      });
    }

    return columns;
  }

  private inferSqlType(value: unknown, dbType: DestinationDbType): string {
    if (typeof value === 'number') return Number.isInteger(value) ? 'INT' : 'FLOAT';
    if (typeof value === 'boolean') return dbType === 'postgresql' ? 'BOOLEAN' : 'TINYINT';
    if (value instanceof Date) return 'DATETIME';
    const str = String(value ?? '');
    if (str.length > 255) return 'TEXT';
    return dbType === 'postgresql' ? 'TEXT' : 'VARCHAR(500)';
  }

  private async writeMySQL(
    dest: DataDestination,
    rows: Record<string, unknown>[],
    columns: ColumnDef[],
  ): Promise<{ rowsWritten: number; tableCreated: boolean }> {
    const mysql = require('mysql2/promise');
    const conn = await mysql.createConnection(dest.connectionString);
    try {
      const [tables] = await conn.query(`SHOW TABLES LIKE ?`, [dest.tableName]);
      const tableExists = (tables as unknown[]).length > 0;

      if (!tableExists && !dest.autoCreateTable) {
        throw new Error(`Table "${dest.tableName}" does not exist and autoCreateTable is disabled`);
      }

      if (!tableExists && dest.autoCreateTable) {
        const colDefs = columns
          .map((c) => `\`${c.name}\` ${c.type}`)
          .join(', ');
        await conn.query(`CREATE TABLE \`${dest.tableName}\` (id INT AUTO_INCREMENT PRIMARY KEY, ${colDefs})`);
      }

      const dataCols = columns.filter((c) => c.sourceField !== '__auto_timestamp__');
      const colNames = dataCols.map((c) => `\`${c.name}\``).join(', ');
      const placeholders = dataCols.map(() => '?').join(', ');

      let written = 0;
      for (let i = 0; i < rows.length; i += 500) {
        const batch = rows.slice(i, i + 500);
        for (const row of batch) {
          const values = dataCols.map((c) => row[c.sourceField] ?? null);
          await conn.query(`INSERT INTO \`${dest.tableName}\` (${colNames}) VALUES (${placeholders})`, values);
          written++;
        }
      }

      return { rowsWritten: written, tableCreated: !tableExists };
    } finally {
      await conn.end();
    }
  }

  private async writeMSSQL(
    dest: DataDestination,
    rows: Record<string, unknown>[],
    columns: ColumnDef[],
  ): Promise<{ rowsWritten: number; tableCreated: boolean }> {
    const mssql = require('mssql');
    const pool = await mssql.connect(dest.connectionString);
    try {
      const tableCheckResult = await pool.request().query(
        `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = '${dest.tableName}'`,
      );
      const tableExists = tableCheckResult.recordset.length > 0;

      if (!tableExists && !dest.autoCreateTable) {
        throw new Error(`Table "${dest.tableName}" does not exist and autoCreateTable is disabled`);
      }

      if (!tableExists && dest.autoCreateTable) {
        const colDefs = columns.map((c) => `[${c.name}] ${c.type}`).join(', ');
        await pool.request().query(`CREATE TABLE [${dest.tableName}] (id INT IDENTITY(1,1) PRIMARY KEY, ${colDefs})`);
      }

      const dataCols = columns.filter((c) => c.sourceField !== '__auto_timestamp__');
      const colNames = dataCols.map((c) => `[${c.name}]`).join(', ');

      let written = 0;
      for (let i = 0; i < rows.length; i += 500) {
        const batch = rows.slice(i, i + 500);
        for (const row of batch) {
          const request = pool.request();
          const paramPlaceholders = dataCols.map((c, idx) => {
            const val = row[c.sourceField] ?? null;
            request.input(`p${idx}`, val);
            return `@p${idx}`;
          }).join(', ');
          await request.query(`INSERT INTO [${dest.tableName}] (${colNames}) VALUES (${paramPlaceholders})`);
          written++;
        }
      }

      return { rowsWritten: written, tableCreated: !tableExists };
    } finally {
      await pool.close();
    }
  }

  private async writePostgreSQL(
    dest: DataDestination,
    rows: Record<string, unknown>[],
    columns: ColumnDef[],
  ): Promise<{ rowsWritten: number; tableCreated: boolean }> {
    const { Client } = require('pg');
    const client = new Client({ connectionString: dest.connectionString });
    await client.connect();
    try {
      const tableCheckResult = await client.query(
        `SELECT table_name FROM information_schema.tables WHERE table_name = $1`,
        [dest.tableName],
      );
      const tableExists = tableCheckResult.rows.length > 0;

      if (!tableExists && !dest.autoCreateTable) {
        throw new Error(`Table "${dest.tableName}" does not exist and autoCreateTable is disabled`);
      }

      if (!tableExists && dest.autoCreateTable) {
        const colDefs = columns.map((c) => `"${c.name}" ${c.type}`).join(', ');
        await client.query(`CREATE TABLE "${dest.tableName}" (id SERIAL PRIMARY KEY, ${colDefs})`);
      }

      const dataCols = columns.filter((c) => c.sourceField !== '__auto_timestamp__');
      const colNames = dataCols.map((c) => `"${c.name}"`).join(', ');

      let written = 0;
      for (let i = 0; i < rows.length; i += 500) {
        const batch = rows.slice(i, i + 500);
        for (const row of batch) {
          const values = dataCols.map((c) => row[c.sourceField] ?? null);
          const placeholders = values.map((_, idx) => `$${idx + 1}`).join(', ');
          await client.query(`INSERT INTO "${dest.tableName}" (${colNames}) VALUES (${placeholders})`, values);
          written++;
        }
      }

      return { rowsWritten: written, tableCreated: !tableExists };
    } finally {
      await client.end();
    }
  }

  private writeSQLite(
    dest: DataDestination,
    rows: Record<string, unknown>[],
    columns: ColumnDef[],
  ): { rowsWritten: number; tableCreated: boolean } {
    const Database = require('better-sqlite3');
    const db = new Database(dest.connectionString);
    try {
      const existingRow = db
        .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`)
        .get(dest.tableName);
      const tableExists = !!existingRow;

      if (!tableExists && !dest.autoCreateTable) {
        throw new Error(`Table "${dest.tableName}" does not exist and autoCreateTable is disabled`);
      }

      if (!tableExists && dest.autoCreateTable) {
        const colDefs = columns.map((c) => `\`${c.name}\` ${c.type}`).join(', ');
        db.prepare(`CREATE TABLE \`${dest.tableName}\` (id INTEGER PRIMARY KEY AUTOINCREMENT, ${colDefs})`).run();
      }

      const dataCols = columns.filter((c) => c.sourceField !== '__auto_timestamp__');
      const colNames = dataCols.map((c) => `\`${c.name}\``).join(', ');
      const placeholders = dataCols.map(() => '?').join(', ');
      const stmt = db.prepare(`INSERT INTO \`${dest.tableName}\` (${colNames}) VALUES (${placeholders})`);

      let written = 0;
      const insertMany = db.transaction((batchRows: Record<string, unknown>[]) => {
        for (const row of batchRows) {
          const values = dataCols.map((c) => row[c.sourceField] ?? null);
          stmt.run(...values);
          written++;
        }
      });

      for (let i = 0; i < rows.length; i += 500) {
        insertMany(rows.slice(i, i + 500));
      }

      return { rowsWritten: written, tableCreated: !tableExists };
    } finally {
      db.close();
    }
  }
}
