import type { FastifyRequest, FastifyReply } from 'fastify';

export function createAuthHook(apiKey: string | undefined) {
  return async function authHook(req: FastifyRequest, reply: FastifyReply) {
    // Skip auth if no API key configured
    if (!apiKey) return;

    // Skip auth for health endpoint
    if (req.url === '/api/health') return;

    // Skip non-API routes
    if (!req.url.startsWith('/api/')) return;

    const authHeader = req.headers.authorization;
    const apiKeyHeader = req.headers['x-api-key'] as string | undefined;

    const token = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7)
      : apiKeyHeader;

    if (token !== apiKey) {
      reply.status(401).send({ error: 'Unauthorized — provide API key via Authorization: Bearer <key> or X-API-Key: <key> header' });
    }
  };
}
