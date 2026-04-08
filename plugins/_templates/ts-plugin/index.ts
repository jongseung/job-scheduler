/**
 * TypeScript 플러그인 템플릿
 *
 * 사용법:
 *   1. 이 폴더를 복사하여 plugins/ 아래에 새 이름으로 만드세요
 *      예: plugins/my-api-caller/
 *   2. index.ts를 수정하여 원하는 로직을 구현하세요
 *   3. TypeScript를 컴파일: npx tsc index.ts --outDir . --esModuleInterop
 *      또는 직접 index.js로 작성해도 됩니다
 *   4. 서버를 재시작하면 자동으로 플러그인이 로드됩니다
 */

import type {
  JobPlugin,
  PluginMetadata,
  PluginContext,
  PluginResult,
  ValidationResult,
} from '@job-scheduler/core';

class MyPlugin implements JobPlugin {
  metadata(): PluginMetadata {
    return {
      name: 'my-plugin', // ← 고유한 이름으로 변경하세요
      version: '1.0.0',
      description: '나의 커스텀 플러그인',
      parameterSchema: {
        type: 'object',
        properties: {
          // 여기에 파라미터를 정의하세요
          // 웹 UI에서 자동으로 폼이 생성됩니다
          message: {
            type: 'string',
            title: '메시지',
            description: '출력할 메시지',
            default: 'Hello World',
          },
          count: {
            type: 'number',
            title: '반복 횟수',
            description: '작업을 반복할 횟수',
            default: 1,
            minimum: 1,
            maximum: 100,
          },
        },
        required: ['message'],
      },
    };
  }

  // 선택: 파라미터 유효성 검사
  validateParams(params: Record<string, unknown>): ValidationResult {
    if (!params.message || typeof params.message !== 'string') {
      return { valid: false, errors: ['message는 필수 문자열입니다'] };
    }
    return { valid: true };
  }

  // 선택: 초기화 (서버 시작 시 한 번 호출)
  // DB 커넥션 풀, 브라우저 인스턴스 등을 여기서 설정
  // async initialize(config: PluginConfig): Promise<void> {
  //   console.log('플러그인 초기화:', config.dataDir);
  // }

  // 필수: 잡 실행 로직
  async execute(params: Record<string, unknown>, context: PluginContext): Promise<PluginResult> {
    const message = params.message as string;
    const count = (params.count as number) ?? 1;

    context.logger.info('작업 시작', { message, count });

    const results: string[] = [];

    for (let i = 0; i < count; i++) {
      // 취소 확인
      if (context.signal.aborted) {
        throw new Error('작업이 취소되었습니다');
      }

      // 진행률 보고 (대시보드에 실시간 표시)
      context.reportProgress(Math.round(((i + 1) / count) * 100), `${i + 1}/${count} 처리 중...`);

      // === 여기에 실제 작업 로직을 구현하세요 ===
      results.push(`${message} #${i + 1}`);

      // 시뮬레이션 대기 (실제 코드에서는 제거)
      await new Promise((r) => setTimeout(r, 500));
    }

    context.logger.info('작업 완료', { totalResults: results.length });

    // 결과 반환
    return {
      data: { rows: results, message: `${count}개 작업 완료` },
      metadata: {
        rowCount: results.length,
        sizeBytes: JSON.stringify(results).length,
      },
    };
  }

  // 선택: 정리 (서버 종료 시 호출)
  // async cleanup(): Promise<void> {
  //   console.log('플러그인 정리');
  // }
}

// 반드시 인스턴스를 default export 해야 합니다
export default new MyPlugin();
