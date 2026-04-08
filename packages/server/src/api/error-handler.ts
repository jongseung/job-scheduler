import type { FastifyInstance, FastifyError } from 'fastify';

export interface ApiErrorResponse {
  error: string;
  code: string;
  details?: unknown;
}

const STATUS_CODE_MAP: Record<number, string> = {
  400: 'BAD_REQUEST',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'VALIDATION_ERROR',
  500: 'INTERNAL_ERROR',
};

export function sendError(
  reply: { status: (code: number) => { send: (body: ApiErrorResponse) => void } },
  statusCode: number,
  error: string,
  code?: string,
  details?: unknown,
): void {
  reply.status(statusCode).send({
    error,
    code: code ?? STATUS_CODE_MAP[statusCode] ?? 'UNKNOWN_ERROR',
    ...(details !== undefined ? { details } : {}),
  });
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError, _req, reply) => {
    // Fastify validation errors (from ajv schema validation)
    if (err.validation) {
      const details = err.validation.map((v) => {
        const field = v.instancePath ? v.instancePath.slice(1) : (v.params as Record<string, unknown>)?.['missingProperty'] ?? 'unknown';
        return `${field}: ${v.message}`;
      });
      reply.status(400).send({
        error: 'Validation failed',
        code: 'VALIDATION_ERROR',
        details,
      } satisfies ApiErrorResponse);
      return;
    }

    // Known Fastify errors with statusCode
    const statusCode = err.statusCode ?? 500;
    reply.status(statusCode).send({
      error: err.message || 'Internal server error',
      code: STATUS_CODE_MAP[statusCode] ?? 'INTERNAL_ERROR',
    } satisfies ApiErrorResponse);
  });
}
