import type { FastifyInstance } from 'fastify';
import type { JobRepository } from '../../repositories/job-repository';

interface Deps {
  jobRepo: JobRepository;
}

export function registerExecutionRoutes(app: FastifyInstance, deps: Deps): void {
  const { jobRepo } = deps;

  // List recent executions with pagination
  app.get<{ Querystring: { limit?: string; offset?: string; sort?: string } }>(
    '/api/executions',
    async (req) => {
      const limit = Math.min(parseInt(req.query.limit ?? '100', 10), 500);
      const offset = parseInt(req.query.offset ?? '0', 10);
      // sort param is accepted but currently the repository always uses created_at DESC
      const executions = jobRepo.getRecentExecutions(limit, offset);
      const total = jobRepo.countExecutions();
      return { data: executions, total, limit, offset };
    },
  );

  // Get execution detail
  app.get<{ Params: { id: string } }>('/api/executions/:id', async (req, reply) => {
    const execution = jobRepo.getExecution(req.params.id);
    if (!execution) return reply.status(404).send({ error: 'Execution not found' });
    return execution;
  });

  // Get execution logs
  app.get<{ Params: { id: string }; Querystring: { limit?: string } }>(
    '/api/executions/:id/logs',
    async (req, reply) => {
      const execution = jobRepo.getExecution(req.params.id);
      if (!execution) return reply.status(404).send({ error: 'Execution not found' });

      const logs = jobRepo.getLogsByExecutionId(req.params.id);
      return { executionId: req.params.id, logs };
    },
  );
}
