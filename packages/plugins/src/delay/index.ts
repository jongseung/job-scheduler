import type { JobPlugin, PluginMetadata, PluginContext } from '@job-scheduler/core';
import type { PluginResult } from '@job-scheduler/core';

class DelayPlugin implements JobPlugin {
  metadata(): PluginMetadata {
    return {
      name: 'delay',
      version: '1.0.0',
      description: 'Wait for a specified duration. Useful for API rate limiting or sequencing in workflows.',
      parameterSchema: {
        type: 'object',
        properties: {
          seconds: { type: 'number', title: 'Seconds', description: 'Wait duration in seconds', default: 5, minimum: 1, maximum: 300 },
          message: { type: 'string', title: 'Message', description: 'Log message during wait', default: 'Waiting...' },
        },
        required: ['seconds'],
      },
    };
  }

  async execute(params: Record<string, unknown>, context: PluginContext): Promise<PluginResult> {
    const seconds = Number(params.seconds ?? 5);
    const message = String(params.message ?? 'Waiting...');

    context.logger.info(`Delay: ${seconds}s — ${message}`);

    for (let i = 0; i < seconds; i++) {
      if (context.signal.aborted) throw new Error('Cancelled');
      context.reportProgress(Math.round((i / seconds) * 100), `${message} (${seconds - i}s remaining)`);
      await new Promise((r) => setTimeout(r, 1000));
    }

    context.reportProgress(100, 'Done');
    // Pass through input data
    return {
      data: context.input?.data ?? { delayed: true, seconds },
      metadata: { sizeBytes: 0 },
    };
  }
}

export default new DelayPlugin();
