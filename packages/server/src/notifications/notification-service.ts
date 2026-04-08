import https from 'https';
import http from 'http';
import type { JobDefinition, JobExecution } from '@job-scheduler/core';

// 사내 환경: SSL 인증서 검증 비활성화 (자체 서명 인증서 허용)
const insecureAgent = new https.Agent({ rejectUnauthorized: false });

export class NotificationService {
  constructor(private apiUrl: string | undefined) {}

  async notify(
    job: JobDefinition,
    execution: JobExecution,
    type: 'success' | 'failure',
  ): Promise<void> {
    if (!this.apiUrl) return; // No API URL configured
    if (!job.notification?.enabled) return;
    if (!job.notification.chatId) return;
    if (type === 'success' && !job.notification.onSuccess) return;
    if (type === 'failure' && !job.notification.onFailure) return;

    try {
      await this.sendMessage(job.notification.chatId, job, execution, type);
    } catch (err) {
      console.warn(
        `[Notification] 전송 실패 "${job.name}":`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  private sendMessage(
    chatId: string,
    job: JobDefinition,
    execution: JobExecution,
    type: 'success' | 'failure',
  ): Promise<void> {
    const apiUrl = this.apiUrl!;

    const emoji = type === 'success' ? '✅' : '❌';
    const statusText = type === 'success' ? '완료' : '실패';
    const duration = execution.durationMs ? `${(execution.durationMs / 1000).toFixed(1)}초` : '-';

    const message = [
      `${emoji} Job ${statusText}: ${job.name}`,
      `상태: ${execution.status}`,
      `소요시간: ${duration}`,
      execution.error ? `에러: ${execution.error}` : '',
      `실행 ID: ${execution.id}`,
    ]
      .filter(Boolean)
      .join('\n');

    // 자동 감지: 숫자만 → 수신자 ID, 영문/혼합 → Chat ID
    const idType = /^\d+$/.test(chatId.trim()) ? 'chatId' : 'recipientId';

    const payload = JSON.stringify({
      [idType]: chatId,
      message,
      jobId: job.id,
      jobName: job.name,
      executionId: execution.id,
      status: execution.status,
      type: type === 'success' ? 'job.completed' : 'job.failed',
    });

    return new Promise((resolve, reject) => {
      let url: URL;
      try {
        url = new URL(apiUrl);
      } catch {
        reject(new Error(`Invalid API URL: ${apiUrl}`));
        return;
      }

      const isHttps = url.protocol === 'https:';
      const options: https.RequestOptions = {
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname + url.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'User-Agent': 'JobScheduler/2.0',
        },
        // 사내 환경: SSL 검증 비활성화
        ...(isHttps ? { agent: insecureAgent } : {}),
      };

      const transport = isHttps ? https : http;
      const req = transport.request(options, (res) => {
        res.resume();
        res.on('end', resolve);
      });

      req.on('error', reject);
      req.setTimeout(10000, () => {
        req.destroy(new Error('API request timed out'));
      });

      req.write(payload);
      req.end();
    });
  }
}
