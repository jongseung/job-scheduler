import type { FastifyInstance } from 'fastify';
import type { EnvVariableRepository } from '../../repositories/env-variable-repository';

interface Deps {
  envRepo: EnvVariableRepository;
}

interface EnvCreateBody {
  key: string;
  value: string;
  isSecret?: boolean;
}

const envCreateSchema = {
  body: {
    type: 'object',
    required: ['key', 'value'],
    properties: {
      key: { type: 'string', minLength: 1 },
      value: { type: 'string' },
      isSecret: { type: 'boolean', default: false },
    },
  },
};

export function registerEnvRoutes(app: FastifyInstance, deps: Deps): void {
  const { envRepo } = deps;

  // List all env vars (secrets show ***)
  app.get('/api/env', async () => {
    return envRepo.getAll().map((v) => ({
      key: v.key,
      value: v.isSecret ? '***' : v.value,
      isSecret: v.isSecret,
    }));
  });

  // Create or update env var
  app.post<{ Body: EnvCreateBody }>(
    '/api/env',
    { schema: envCreateSchema },
    async (req, reply) => {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(req.body.key)) {
        return reply.status(400).send({ error: 'Key must be alphanumeric with underscores (e.g., MY_VAR_1)' });
      }
      const saved = envRepo.upsert(req.body.key, req.body.value, req.body.isSecret ?? false);
      return {
        key: saved.key,
        value: saved.isSecret ? '***' : saved.value,
        isSecret: saved.isSecret,
      };
    },
  );

  // Delete env var
  app.delete<{ Params: { key: string } }>('/api/env/:key', async (req, reply) => {
    const deleted = envRepo.delete(req.params.key);
    if (!deleted) return reply.status(404).send({ error: 'Environment variable not found' });
    return { success: true };
  });
}
