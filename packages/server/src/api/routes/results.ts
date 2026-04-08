import type { FastifyInstance } from 'fastify';
import type { JobResultsRepository } from '../../repositories/job-results-repository';

interface Deps {
  jobResultsRepo: JobResultsRepository;
}

export function registerResultRoutes(app: FastifyInstance, deps: Deps): void {
  const { jobResultsRepo } = deps;

  // GET /api/results/:executionId — Get results for an execution (paginated)
  app.get<{ Params: { executionId: string }; Querystring: { limit?: string; offset?: string } }>(
    '/api/results/:executionId',
    async (req, reply) => {
      const limit = Math.min(parseInt(req.query.limit ?? '25', 10), 1000);
      const offset = parseInt(req.query.offset ?? '0', 10);
      const result = jobResultsRepo.getByExecutionId(req.params.executionId, limit, offset);
      if (result.total === 0) {
        return reply.status(404).send({ error: 'No results found for this execution' });
      }
      return result;
    },
  );

  // GET /api/results/job/:jobId — Get latest results for a job
  app.get<{ Params: { jobId: string }; Querystring: { limit?: string; offset?: string } }>(
    '/api/results/job/:jobId',
    async (req, reply) => {
      const limit = Math.min(parseInt(req.query.limit ?? '25', 10), 1000);
      const offset = parseInt(req.query.offset ?? '0', 10);
      const result = jobResultsRepo.getByJobId(req.params.jobId, limit, offset);
      if (result.total === 0) {
        return reply.status(404).send({ error: 'No results found for this job' });
      }
      return result;
    },
  );

  // GET /api/results/:executionId/columns — Get column names
  app.get<{ Params: { executionId: string } }>(
    '/api/results/:executionId/columns',
    async (req, reply) => {
      const columns = jobResultsRepo.getColumns(req.params.executionId);
      if (columns.length === 0) {
        return reply.status(404).send({ error: 'No results found for this execution' });
      }
      return { columns };
    },
  );

  // GET /api/results/:executionId/export — Export as CSV
  app.get<{ Params: { executionId: string } }>(
    '/api/results/:executionId/export',
    async (req, reply) => {
      const { rows } = jobResultsRepo.getByExecutionId(req.params.executionId, 100000, 0);
      if (rows.length === 0) {
        return reply.status(404).send({ error: 'No results' });
      }

      const columns = Object.keys(rows[0]);
      const csv = [
        columns.join(','),
        ...rows.map((row) => columns.map((c) => JSON.stringify(row[c] ?? '')).join(',')),
      ].join('\n');

      void reply.header('Content-Type', 'text/csv');
      void reply.header(
        'Content-Disposition',
        `attachment; filename=results-${req.params.executionId}.csv`,
      );
      return csv;
    },
  );

  // DELETE /api/results/:executionId — Delete results for an execution
  app.delete<{ Params: { executionId: string } }>(
    '/api/results/:executionId',
    async (req, reply) => {
      const deleted = jobResultsRepo.deleteByExecutionId(req.params.executionId);
      if (deleted === 0) {
        return reply.status(404).send({ error: 'No results found for this execution' });
      }
      return { success: true, deleted };
    },
  );
}
