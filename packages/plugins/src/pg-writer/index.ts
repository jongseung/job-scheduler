import type { JobPlugin, PluginMetadata, PluginConfig, PluginContext, ValidationResult } from '@job-scheduler/core';
import type { PluginResult } from '@job-scheduler/core';

interface PgWriterParams {
  connection_string: string;
  table: string;
  column_mapping?: Record<string, string>;
  upsert_key?: string;
  batch_size?: number;
}

export class PgWriterPlugin implements JobPlugin {
  metadata(): PluginMetadata {
    return {
      name: 'pg-writer',
      version: '1.0.0',
      description: 'Writes JSON row data from a previous workflow step into a PostgreSQL table.',
      parameterSchema: {
        type: 'object',
        properties: {
          connection_string: {
            type: 'string',
            title: 'Connection String',
            description: 'PostgreSQL connection string (e.g. postgresql://user:pass@host:5432/dbname)',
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
            description: 'When set, performs an upsert (INSERT ... ON CONFLICT DO UPDATE) on this column.',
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
        required: ['connection_string', 'table'],
      },
    };
  }

  async initialize(_config: PluginConfig): Promise<void> {
    // No persistent resources needed at init time
  }

  validateParams(params: Record<string, unknown>): ValidationResult {
    const errors: string[] = [];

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
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Client } = require('pg') as typeof import('pg');

    const p = params as unknown as PgWriterParams;
    const batchSize = p.batch_size ?? 1000;

    const inputRows = this._extractRows(context.input);
    context.logger.info('Starting PostgreSQL write', {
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

    const mappedRows = this._applyColumnMapping(inputRows, p.column_mapping);
    const client = new Client({ connectionString: p.connection_string });
    await client.connect();

    try {
      const columns = Object.keys(mappedRows[0]!);
      const batches = this._chunk(mappedRows, batchSize);
      let rowsWritten = 0;

      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i]!;

        if (p.upsert_key) {
          // Build INSERT ... ON CONFLICT (upsert_key) DO UPDATE
          const setClauses = columns
            .filter((c) => c !== p.upsert_key)
            .map((c) => `"${c}" = EXCLUDED."${c}"`)
            .join(', ');

          for (const row of batch) {
            const values = columns.map((c) => row[c] ?? null);
            const placeholders = columns.map((_, idx) => `$${idx + 1}`).join(', ');
            const colList = columns.map((c) => `"${c}"`).join(', ');
            const sql = `INSERT INTO "${p.table}" (${colList}) VALUES (${placeholders}) ON CONFLICT ("${p.upsert_key}") DO UPDATE SET ${setClauses}`;
            await client.query(sql, values);
          }
        } else {
          // Bulk INSERT via multi-row VALUES
          const colList = columns.map((c) => `"${c}"`).join(', ');
          const allValues: unknown[] = [];
          const rowPlaceholders = batch.map((row, rowIdx) => {
            const placeholders = columns.map((c, colIdx) => {
              allValues.push(row[c] ?? null);
              return `$${rowIdx * columns.length + colIdx + 1}`;
            });
            return `(${placeholders.join(', ')})`;
          });
          const sql = `INSERT INTO "${p.table}" (${colList}) VALUES ${rowPlaceholders.join(', ')}`;
          await client.query(sql, allValues);
        }

        rowsWritten += batch.length;
        const pct = Math.round(((i + 1) / batches.length) * 90);
        context.reportProgress(pct, `Wrote ${rowsWritten} rows...`);
      }

      context.reportProgress(100, `Done — ${rowsWritten} rows written`);
      context.logger.info('PostgreSQL write complete', { rowsWritten });

      return {
        data: { rowsWritten },
        metadata: { rowCount: rowsWritten, sizeBytes: 0 },
      };
    } finally {
      await client.end();
    }
  }

  private _extractRows(input: PluginResult | null): Record<string, unknown>[] {
    if (!input?.data) return [];
    const data = input.data;
    if (Array.isArray(data['rows'])) {
      return data['rows'] as Record<string, unknown>[];
    }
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
      for (const key of Object.keys(row)) {
        if (!(key in mapping) && !(key in out)) {
          out[key] = row[key];
        }
      }
      return out;
    });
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

export default new PgWriterPlugin();
