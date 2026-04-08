import type { JobPlugin, PluginMetadata, PluginConfig, PluginContext, ValidationResult } from '@job-scheduler/core';
import type { PluginResult } from '@job-scheduler/core';
import axios from 'axios';
import * as cheerio from 'cheerio';

export class HttpScraperPlugin implements JobPlugin {
  metadata(): PluginMetadata {
    return {
      name: 'http-scraper',
      version: '1.0.0',
      description: 'Scrapes data from web pages using CSS selectors over HTTP.',
      parameterSchema: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            title: 'URL',
            description: 'The URL to scrape.',
          },
          selectors: {
            type: 'object',
            title: 'CSS Selectors',
            description: 'Map of field name to CSS selector string.',
          },
          method: {
            type: 'string',
            title: 'Method',
            description: 'Scraping method. Only "http" is supported currently.',
            enum: ['http', 'browser'],
            default: 'http',
          },
          headers: {
            type: 'object',
            title: 'Request Headers',
            description: 'Optional HTTP headers to send with the request.',
          },
        },
        required: ['url', 'selectors'],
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

    if (!params['selectors'] || typeof params['selectors'] !== 'object' || Array.isArray(params['selectors'])) {
      errors.push('selectors is required and must be an object mapping field names to CSS selectors');
    }

    const method = params['method'];
    if (method !== undefined && method !== 'http' && method !== 'browser') {
      errors.push('method must be "http" or "browser"');
    }

    return { valid: errors.length === 0, errors };
  }

  async execute(params: Record<string, unknown>, context: PluginContext): Promise<PluginResult> {
    const url = params['url'] as string;
    const selectors = params['selectors'] as Record<string, string>;
    const method = (params['method'] as string | undefined) ?? 'http';
    const headers = (params['headers'] as Record<string, string> | undefined) ?? {};

    if (method === 'browser') {
      throw new Error('Browser method is not yet implemented. Use method: "http".');
    }

    context.logger.info('Fetching URL', { url, method });
    context.reportProgress(10, 'Fetching page...');

    const response = await axios.get<string>(url, {
      headers: {
        'User-Agent': 'JobScheduler/1.0 HttpScraperPlugin',
        ...headers,
      },
      responseType: 'text',
      signal: context.signal as AbortSignal,
      timeout: 30_000,
    });

    context.reportProgress(50, 'Parsing HTML...');
    context.logger.info('Page fetched', { status: response.status, contentLength: response.data.length });

    const $ = cheerio.load(response.data);
    const rows: Record<string, string>[] = [];

    // Determine how many items the first selector matches to know row count
    const selectorEntries = Object.entries(selectors);
    if (selectorEntries.length === 0) {
      throw new Error('selectors must contain at least one entry');
    }

    const [firstKey, firstSelector] = selectorEntries[0]!;
    const firstMatches = $(firstSelector);
    const rowCount = firstMatches.length;

    context.logger.info('Selector match count', { selector: firstSelector, count: rowCount });

    if (rowCount === 0) {
      // No matches — return empty array
      context.reportProgress(100, 'Done (no matches)');
      return {
        data: { rows: [] },
        metadata: { rowCount: 0, sizeBytes: 2, mimeType: 'application/json' },
      };
    }

    for (let i = 0; i < rowCount; i++) {
      const row: Record<string, string> = {};
      for (const [key, selector] of selectorEntries) {
        row[key] = $(selector).eq(i).text().trim();
      }
      rows.push(row);
    }

    // First selector reported separately already; avoid unused-var lint error
    void firstKey;

    context.reportProgress(90, 'Serialising results...');

    const resultJson = JSON.stringify({ rows });
    const sizeBytes = Buffer.byteLength(resultJson, 'utf8');

    context.reportProgress(100, `Done — ${rows.length} rows`);
    context.logger.info('Scrape complete', { rowCount: rows.length, sizeBytes });

    return {
      data: { rows } as Record<string, unknown>,
      metadata: { rowCount: rows.length, sizeBytes, mimeType: 'application/json' },
    };
  }

  async cleanup(): Promise<void> {
    // Nothing to clean up
  }
}

export default new HttpScraperPlugin();
