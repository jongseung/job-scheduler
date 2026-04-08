import type { JobPlugin, PluginMetadata, PluginContext, ValidationResult } from '@job-scheduler/core';
import type { PluginResult } from '@job-scheduler/core';
import https from 'https';
import http from 'http';

const insecureAgent = new https.Agent({ rejectUnauthorized: false });

class InternalNotifyPlugin implements JobPlugin {
  metadata(): PluginMetadata {
    return {
      name: 'internal-notify',
      version: '1.0.0',
      description: '사내 메시지 API를 통해 알림을 전송합니다. 수신자 ID 또는 Chat ID로 메시지를 보냅니다.',
      parameterSchema: {
        type: 'object',
        properties: {
          api_url: {
            type: 'string',
            title: 'API URL',
            description: '사내 메시지 API 엔드포인트 (예: https://internal-api.company.com/message)',
          },
          recipient: {
            type: 'string',
            title: '수신자',
            description: '숫자 → 수신자 ID, 영문/혼합 → Chat ID (자동 감지)',
          },
          message: {
            type: 'string',
            title: '메시지',
            description: '전송할 메시지 내용. 비워두면 이전 스텝의 결과를 요약하여 전송합니다.',
          },
          include_data: {
            type: 'boolean',
            title: '결과 데이터 포함',
            description: '이전 워크플로우 스텝의 결과 데이터를 메시지에 포함',
            default: false,
          },
        },
        required: ['api_url', 'recipient'],
      },
    };
  }

  validateParams(params: Record<string, unknown>): ValidationResult {
    if (!params.api_url || typeof params.api_url !== 'string') {
      return { valid: false, errors: ['api_url은 필수입니다'] };
    }
    if (!params.recipient || typeof params.recipient !== 'string') {
      return { valid: false, errors: ['수신자는 필수입니다'] };
    }
    try {
      new URL(params.api_url as string);
    } catch {
      return { valid: false, errors: ['유효하지 않은 API URL입니다'] };
    }
    return { valid: true };
  }

  async execute(params: Record<string, unknown>, context: PluginContext): Promise<PluginResult> {
    const apiUrl = params.api_url as string;
    const recipient = params.recipient as string;
    const includeData = params.include_data as boolean ?? false;

    context.reportProgress(10, '메시지 준비 중...');

    // Build message
    let message = params.message as string ?? '';
    if (!message && context.input?.data) {
      // Auto-generate from previous step result
      const data = context.input.data;
      const rowCount = (data as Record<string,unknown>).rows 
        ? ((data as Record<string,unknown>).rows as unknown[]).length 
        : Object.keys(data).length;
      message = `워크플로우 스텝 완료\n결과: ${rowCount}개 항목`;
    }
    if (!message) message = '잡 실행 완료';

    if (includeData && context.input?.data) {
      const summary = JSON.stringify(context.input.data, null, 2);
      if (summary.length <= 2000) {
        message += '\n\n--- 결과 데이터 ---\n' + summary;
      } else {
        message += '\n\n--- 결과 요약 ---\n(데이터가 너무 큽니다. 대시보드에서 확인하세요.)';
      }
    }

    // Auto-detect recipient type
    const idType = /^\d+$/.test(recipient.trim()) ? 'recipientId' : 'chatId';

    const payload = JSON.stringify({
      [idType]: recipient,
      message,
    });

    context.reportProgress(50, '메시지 전송 중...');
    context.logger.info('Sending notification', { apiUrl, recipient, idType, messageLength: message.length });

    await this.sendRequest(apiUrl, payload);

    context.reportProgress(100, '전송 완료');
    context.logger.info('Notification sent successfully');

    return {
      data: { sent: true, recipient, idType, messageLength: message.length },
      metadata: { sizeBytes: payload.length },
    };
  }

  private sendRequest(apiUrl: string, payload: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const url = new URL(apiUrl);
      const isHttps = url.protocol === 'https:';
      const options: https.RequestOptions = {
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname + url.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'User-Agent': 'JobScheduler-Plugin/2.0',
        },
        ...(isHttps ? { agent: insecureAgent } : {}),
      };
      const transport = isHttps ? https : http;
      const req = transport.request(options, (res) => { res.resume(); res.on('end', resolve); });
      req.on('error', reject);
      req.setTimeout(10000, () => req.destroy(new Error('Request timed out')));
      req.write(payload);
      req.end();
    });
  }
}

export default new InternalNotifyPlugin();
