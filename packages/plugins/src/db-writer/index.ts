import type { JobPlugin, PluginMetadata, PluginConfig, PluginContext, ValidationResult } from '@job-scheduler/core';
import type { PluginResult } from '@job-scheduler/core';

type DbType = 'mssql' | 'mysql';

interface DbWriterParams {
  db_type: DbType;
  connection_string: string;
  table: string;
  column_mapping?: Record<string, string>;
  upsert_key?: string;
  batch_size?: number;
}

export class DbWriterPlugin implements JobPlugin {
  metadata(): PluginMetadata {
    return {
      name: 'db-writer',
      version: '1.0.0',
      description: 'Writes JSON row data from a previous workflow step into a database table.',
      parameterSchema: {
        type: 'object',
        properties: {
          db_type: {
            type: 'string',
            title: 'Database Type',
            description: 'The target database engine.',
            enum: ['mssql', 'mysql'],
          },
          connection_string: {
            type: 'string',
            title: 'Connection String',
            description: 'Database connection string.',
          },
          table: {
            type: 'string',
            title: 'Target Table',
            description: 'The table to write rows into.',
          },
          column_mapping: {
            type: 'object',
            title: 'Column Mapping',
            description: 'Map input field names to target column names. Identity mapping used when omitted.',
          },
          upsert_key: {
            type: 'string',
            title: 'Upsert Key Column',
            description: 'When set, performs an upsert on this column instead of a plain insert.',
          },
          batch_size: {
            type: 'number',
            title: 'Batch Size',
            description: 'Number of rows per insert batch.',
            default: 1000,
            minimum: 1,
            maximum: 10000,
          },
        },
        required: ['db_type', 'connection_string', 'table'],
      },
    };
  }

  async initialize(_config: PluginConfig): Promise<void> {
    // No persistent resources needed at init time
  }

  validateParams(params: Record<string, unknown>): ValidationResult {
    const errors: string[] = [];

    const dbType = params['db_type'];
    if (dbType !== 'mssql' && dbType !== 'mysql') {
      errors.push('db_type must be "mssql" or "mysql"');
    }
    if (!params['connection_string'] || typeof params['connection_string'] !== 'string') {
      errors.push('connection_string is required and must be a string');
    }
    if (!params['table'] || typeof params['table'] !== 'string') {
      errors.push('table is required and must be a string');
    }
    const batchSize = params['batch_size'];
    if (batchSize !== undefined) {
      const n = Number(batchSize);
      if (!Number.isInteger(n) || n < 1 || n > 10000) {
        errors.push('batch_size must be an integer between 1 and 10000');
      }
    }

    return { valid: errors.length === 0, errors };
  }

  async execute(params: Record<string, unknown>, context: PluginContext): Promise<PluginResult> {
    const p = params as unknown as DbWriterParams;
    const batchSize = p.batch_size ?? 1000;

    // Extract rows from the previous step's result
    const inputRows = this._extractRows(context.input);
    context.logger.info('Starting DB write', {
      db_type: p.db_type,
      table: p.table,
      rowCount: inputRows.length,
      batchSize,
    });

    if (inputRows.length === 0) {
      context.logger.warn('No input rows to write');
      context.reportProgress(100, 'Done — 0 rows written');
      return {
        data: { rowsWritten: 0 },
        metadata: { rowCount: 0, sizeBytes: 0 },
      };
    }

    // Apply column mapping
    const mappedRows = this._applyColumnMapping(inputRows, p.column_mapping);

    let rowsWritten = 0;

    if (p.db_type === 'mssql') {
      rowsWritten = await this._writeMssql(p, mappedRows, batchSize, context);
    } else {
      rowsWritten = await this._writeMysql(p, mappedRows, batchSize, context);
    }

    context.reportProgress(100, `Done — ${rowsWritten} rows written`);
    context.logger.info('DB write complete', { rowsWritten });

    return {
      data: { rowsWritten },
      metadata: { rowCount: rowsWritten, sizeBytes: 0 },
    };
  }

  private _extractRows(input: PluginResult | null): Record<string, unknown>[] {
    if (!input?.data) return [];
    const data = input.data;
    if (Array.isArray(data['rows'])) {
      return data['rows'] as Record<string, unknown>[];
    }
    // Fallback: treat the data object itself as a single row
    return [data as Record<string, unknown>];
  }

  private _applyColumnMapping(
    rows: Record<string, unknown>[],
    mapping: Record<string, string> | undefined,
  ): Record<string, unknown>[] {
    if (!mapping || Object.keys(mapping).length === 0) return rows;
    return rows.map((row) => {
      const out: Record<string, unknown> = {};
      for (const [srcKey, destKey] of Object.entries(mapping)) {
        if (srcKey in row) {
          out[destKey] = row[srcKey];
        }
      }
      // Pass through unmapped keys
      for (const key of Object.keys(row)) {
        if (!(key in mapping) && !(key in out)) {
          out[key] = row[key];
        }
      }
      return out;
    });
  }

  private async _writeMssql(
    p: DbWriterParams,
    rows: Record<string, unknown>[],
    batchSize: number,
    context: PluginContext,
  ): Promise<number> {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mssql = require('mssql') as typeof import('mssql');

    const pool = await mssql.connect(p.connection_string);
    try {
      let written = 0;
      const columns = Object.keys(rows[0]!);
      const batches = this._chunk(rows, batchSize);

      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i]!;
        const table = new mssql.Table(p.table);
        table.create = false;

        for (const col of columns) {
          table.columns.add(col, mssql.NVarChar(mssql.MAX), { nullable: true });
        }
        for (const row of batch) {
          table.rows.add(...columns.map((c) => String(row[c] ?? '')));
        }

        const request = pool.request();
        if (p.upsert_key) {
          // For upsert: fall back to row-by-row MERGE for simplicity
          for (const row of batch) {
            const upsertReq = pool.request();
            const setClauses = columns
              .filter((c) => c !== p.upsert_key)
              .map((c) => {
                upsertReq.input(`set_${c}`, mssql.NVarChar(mssql.MAX), String(row[c] ?? ''));
                return `target.[${c}] = source.[${c}]`;
              })
              .join(', ');
            const insertCols = columns.map((c) => `[${c}]`).join(', ');
            const insertVals = columns
              .map((c) => {
                upsertReq.input(`ins_${c}`, mssql.NVarChar(mssql.MAX), String(row[c] ?? ''));
                return `source.[${c}]`;
              })
              .join(', ');
            upsertReq.input('key_val', mssql.NVarChar(mssql.MAX), String(row[p.upsert_key] ?? ''));

            await upsertReq.query(
              `MERGE [${p.table}] AS target
               USING (SELECT @key_val AS [${p.upsert_key}]) AS source ON target.[${p.upsert_key}] = source.[${p.upsert_key}]
               WHEN MATCHED THEN UPDATE SET ${setClauses}
               WHEN NOT MATCHED THEN INSERT (${insertCols}) VALUES (${insertVals});`,
            );
          }
        } else {
          await request.bulk(table);
        }

        written += batch.length;
        const pct = Math.round(((i + 1) / batches.length) * 90);
        context.reportProgress(pct, `Wrote ${written} rows...`);
      }

      return written;
    } finally {
      await pool.close();
    }
  }

  private async _writeMysql(
    p: DbWriterParams,
    rows: Record<string, unknown>[],
    batchSize: number,
    context: PluginContext,
  ): Promise<number> {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mysql2 = require('mysql2/promise') as typeof import('mysql2/promise');

    const conn = await mysql2.createConnection(p.connection_string);
    try {
      let written = 0;
      const columns = Object.keys(rows[0]!);
      const escapedCols = columns.map((c) => `\`${c}\``).join(', ');
      const placeholders = columns.map(() => '?').join(', ');
      const batches = this._chunk(rows, batchSize);

      let sql: string;
      if (p.upsert_key) {
        const updateCols = columns
          .filter((c) => c !== p.upsert_key)
          .map((c) => `\`${c}\` = VALUES(\`${c}\`)`)
          .join(', ');
        sql = `INSERT INTO \`${p.table}\` (${escapedCols}) VALUES (${placeholders}) ON DUPLICATE KEY UPDATE ${updateCols}`;
      } else {
        sql = `INSERT INTO \`${p.table}\` (${escapedCols}) VALUES (${placeholders})`;
      }

      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i]!;
        const valueRows = batch.map((row) => columns.map((c) => row[c] ?? null));
        await conn.query(sql, [valueRows]);

        written += batch.length;
        const pct = Math.round(((i + 1) / batches.length) * 90);
        context.reportProgress(pct, `Wrote ${written} rows...`);
      }

      return written;
    } finally {
      await conn.end();
    }
  }

  private _chunk<T>(arr: T[], size: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < arr.length; i += size) {
      chunks.push(arr.slice(i, i + size));
    }
    return chunks;
  }

  async cleanup(): Promise<void> {
    // Nothing to clean up
  }
}

export default new DbWriterPlugin();
