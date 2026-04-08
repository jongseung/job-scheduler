import { DEFAULT_ERROR_POLICY, DEFAULT_CONFIG, MAX_INLINE_DATA_BYTES } from '../types';

describe('DEFAULT_ERROR_POLICY', () => {
  it('has retryCount of 0', () => {
    expect(DEFAULT_ERROR_POLICY.retryCount).toBe(0);
  });

  it('has retryDelayMs of 1000', () => {
    expect(DEFAULT_ERROR_POLICY.retryDelayMs).toBe(1000);
  });

  it('has onFailure of stop_workflow', () => {
    expect(DEFAULT_ERROR_POLICY.onFailure).toBe('stop_workflow');
  });
});

describe('DEFAULT_CONFIG', () => {
  it('has port 3000', () => {
    expect(DEFAULT_CONFIG.port).toBe(3000);
  });

  it('has host 0.0.0.0', () => {
    expect(DEFAULT_CONFIG.host).toBe('0.0.0.0');
  });

  it('has workerPoolSize 10', () => {
    expect(DEFAULT_CONFIG.workerPoolSize).toBe(10);
  });

  it('has workerRecycleAfter 100', () => {
    expect(DEFAULT_CONFIG.workerRecycleAfter).toBe(100);
  });

  it('has workerMemoryLimitMB 512', () => {
    expect(DEFAULT_CONFIG.workerMemoryLimitMB).toBe(512);
  });

  it('has jobQueueMaxDepth 100', () => {
    expect(DEFAULT_CONFIG.jobQueueMaxDepth).toBe(100);
  });

  it('has logRetentionDays 30', () => {
    expect(DEFAULT_CONFIG.logRetentionDays).toBe(30);
  });

  it('has dataRetentionDays 7', () => {
    expect(DEFAULT_CONFIG.dataRetentionDays).toBe(7);
  });

  it('has scheduler.missedJobDetection true', () => {
    expect(DEFAULT_CONFIG.scheduler.missedJobDetection).toBe(true);
  });

  it('has no apiKey by default', () => {
    expect(DEFAULT_CONFIG.apiKey).toBeUndefined();
  });
});

describe('MAX_INLINE_DATA_BYTES', () => {
  it('equals 1MB (1048576 bytes)', () => {
    expect(MAX_INLINE_DATA_BYTES).toBe(1_048_576);
  });
});
