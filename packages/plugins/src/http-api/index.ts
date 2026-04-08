import type { JobPlugin, PluginMetadata, PluginConfig, PluginContext, ValidationResult } from '@job-scheduler/core';
import type { PluginResult } from '@job-scheduler/core';
import axios from 'axios';

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';

interface HttpApiParams {
  url: string;
  method?: HttpMethod;
  headers?: Record<string, string>;
  body?: unknown;
  query_params?: Record<string, string>;
  timeout?: number;
}

export class HttpApiPlugin implements JobPlugin {
  metadata(): PluginMetadata {
    return {
      name: 'http-api',
      version: '1.0.0',
      description: 'Make HTTP requests to REST APIs and return the response.',
      parameterSchema: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            title: 'URL',
            description: 'The API endpoint URL.',
          },
          method: {
            type: 'string',
            title: 'HTTP Method',
            description: 'HTTP method to use.',
            enum: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
            default: 'GET',
          },
          headers: {
            type: 'object',
            title: 'Headers',
            description: 'Custom HTTP headers to include in the request.',
          },
          body: {
            type: 'object',
            title: 'Request Body',
            description: 'JSON body for POST/PUT/PATCH requests. If omitted, input data from the previous workflow step is used.',
          },
          query_params: {
            type: 'object',
            title: 'Query Parameters',
            description: 'URL query parameters to append.',
          },
          timeout: {
            type: 'number',
            title: 'Timeout (ms)',
            description: 'Request timeout in milliseconds.',
            default: 30000,
            minimum: 1000,
          },
        },
        required: ['url'],
      },
    };
  }

  async initialize(_config: PluginConfig): Promise<void> {
    // No persistent resources needed
  }

  validateParams(params: Record<string, unknown>): ValidationResult {
    const errors: string[] = [];

    if (!params['url'] || typeof params['url'] !== 'string') {
      errors.push('url is required and must be a string');
    } else {
      try {
        new URL(params['url'] as string);
      } catch {
        errors.push('url must be a valid URL');
      }
    }

    const method = params['method'];
    if (method !== undefined) {
      const validMethods: HttpMethod[] = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'];
      if (!validMethods.includes(method as HttpMethod)) {
        errors.push('method must be one of: GET, POST, PUT, DELETE, PATCH');
      }
    }

    const timeout = params['timeout'];
    if (timeout !== undefined) {
      const n = Number(timeout);
      if (!Number.isFinite(n) || n < 1000) {
        errors.push('timeout must be a number >= 1000');
      }
    }

    return { valid: errors.length === 0, errors };
  }

  async execute(params: Record<string, unknown>, context: PluginContext): Promise<PluginResult> {
    const p = params as unknown as HttpApiParams;
    const method = (p.method ?? 'GET').toUpperCase() as HttpMethod;
    const timeout = p.timeout ?? 30_000;

    // Determine request body: explicit param takes priority, then input from previous step
    let requestBody: unknown = p.body;
    if (requestBody === undefined && context.input?.data && ['POST', 'PUT', 'PATCH'].includes(method)) {
      requestBody = context.input.data;
    }

    context.logger.info('Starting HTTP request', { url: p.url, method });
    context.reportProgress(10, `Sending ${method} ${p.url}...`);

    const startTime = Date.now();

    const response = await axios.request({
      url: p.url,
      method,
      headers: {
        'User-Agent': 'JobScheduler/1.0 HttpApiPlugin',
        ...(requestBody !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(p.headers ?? {}),
      },
      params: p.query_params,
      data: requestBody,
      timeout,
      signal: context.signal as AbortSignal,
      validateStatus: () => true, // Don't throw on non-2xx — return status in result
    });

    const responseTime = Date.now() - startTime;
    context.reportProgress(80, `Got ${response.status} in ${responseTime}ms`);

    // Auto-detect JSON vs text
    const contentType = response.headers['content-type'] ?? '';
    let parsedBody: unknown;
    if (contentType.includes('application/json') || typeof response.data === 'object') {
      parsedBody = response.data;
    } else {
      parsedBody = String(response.data);
    }

    // Normalize response headers to a plain Record<string, string>
    const responseHeaders: Record<string, string> = {};
    for (const [key, val] of Object.entries(response.headers)) {
      responseHeaders[key] = Array.isArray(val) ? val.join(', ') : String(val ?? '');
    }

    context.logger.info('HTTP request complete', {
      status: response.status,
      responseTime,
      contentType,
    });
    context.reportProgress(100, `Done — ${response.status}`);

    const resultData: Record<string, unknown> = {
      statusCode: response.status,
      headers: responseHeaders,
      body: parsedBody,
      responseTime,
    };

    const resultJson = JSON.stringify(resultData);
    const sizeBytes = Buffer.byteLength(resultJson, 'utf8');

    return {
      data: resultData,
      metadata: { sizeBytes, mimeType: 'application/json' },
    };
  }

  async cleanup(): Promise<void> {
    // Nothing to clean up
  }
}

export default new HttpApiPlugin();
