import type { FastifyInstance } from 'fastify';
import type { DataDestination } from '@job-scheduler/core';
import { DataDestinationService } from '../../services/data-destination-service';

interface ValidateBody {
  destination: DataDestination;
  sampleData?: Record<string, unknown>[];
}

interface PreviewBody {
  destination: DataDestination;
  data: Record<string, unknown>[];
}

const dataDestinationSchema = {
  type: 'object',
  required: ['enabled', 'dbType', 'connectionString', 'tableName', 'autoCreateTable', 'validateSchema'],
  properties: {
    enabled: { type: 'boolean' },
    dbType: { type: 'string', enum: ['mysql', 'mssql', 'postgresql', 'sqlite'] },
    connectionString: { type: 'string', minLength: 1 },
    tableName: { type: 'string', minLength: 1 },
    autoCreateTable: { type: 'boolean' },
    validateSchema: { type: 'boolean' },
    columnMapping: { type: 'object' },
    addTimestamp: { type: 'boolean' },
  },
};

const validateSchema = {
  body: {
    type: 'object',
    required: ['destination'],
    properties: {
      destination: dataDestinationSchema,
      sampleData: { type: 'array', items: { type: 'object' } },
    },
  },
};

const previewSchema = {
  body: {
    type: 'object',
    required: ['destination', 'data'],
    properties: {
      destination: dataDestinationSchema,
      data: { type: 'array', items: { type: 'object' } },
    },
  },
};

export function registerDataDestinationRoutes(app: FastifyInstance): void {
  const service = new DataDestinationService();

  // POST /api/data-destination/validate
  app.post<{ Body: ValidateBody }>(
    '/api/data-destination/validate',
    { schema: validateSchema },
    async (req, reply) => {
      try {
        const result = await service.validateDestination(req.body.destination, req.body.sampleData);
        return result;
      } catch (err) {
        return reply.status(500).send({
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  // POST /api/data-destination/preview
  app.post<{ Body: PreviewBody }>(
    '/api/data-destination/preview',
    { schema: previewSchema },
    async (req, reply) => {
      try {
        const columns = service.inferColumns(req.body.data, req.body.destination);
        return {
          columns: columns.map((c) => ({ name: c.name, type: c.type, sourceField: c.sourceField })),
          tableName: req.body.destination.tableName,
        };
      } catch (err) {
        return reply.status(500).send({
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );
}
