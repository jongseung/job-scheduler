const API_BASE = '/api';

const API_KEY = localStorage.getItem('job-scheduler-api-key') || '';

export class ApiError extends Error {
  public code?: string;
  public details?: unknown;

  constructor(
    public status: number,
    message: string,
    code?: string,
    details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.details = details;
  }
}

/** Parse any error into a user-friendly message. */
export function friendlyError(err: unknown): string {
  if (!err) return 'An error occurred.';
  if (err instanceof ApiError) {
    if (err.details && Array.isArray(err.details)) {
      return `${err.message}: ${(err.details as string[]).join(', ')}`;
    }
    return err.message;
  }
  const e = err as Error;
  try {
    const parsed = JSON.parse(e.message) as { error?: string; details?: string[] };
    if (parsed.error) {
      if (parsed.details && Array.isArray(parsed.details)) {
        return `${parsed.error}: ${parsed.details.join(', ')}`;
      }
      return parsed.error;
    }
    return e.message;
  } catch {
    return e.message || 'An error occurred.';
  }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {};
  if (options?.body) {
    headers['Content-Type'] = 'application/json';
  }
  if (API_KEY) {
    headers['X-API-Key'] = API_KEY;
  }
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { ...headers, ...(options?.headers as Record<string, string>) },
    ...options,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    try {
      const body = JSON.parse(text) as { error?: string; code?: string; details?: unknown };
      throw new ApiError(res.status, body.error ?? text, body.code, body.details);
    } catch (parseErr) {
      if (parseErr instanceof ApiError) throw parseErr;
      throw new ApiError(res.status, text);
    }
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: body !== undefined ? JSON.stringify(body) : undefined }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PUT', body: body !== undefined ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PATCH', body: body !== undefined ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
};

// --- Type definitions (matching server API responses) ---

export type JobStatus = 'pending' | 'queued' | 'running' | 'completed' | 'failed';
export type WorkflowStatus = 'pending' | 'running' | 'completed' | 'failed' | 'partially_failed';

export interface ScheduleConfig {
  type: 'cron' | 'once' | 'manual';
  cronExpression?: string;
  runAt?: string;
  timezone?: string;
}

export interface ErrorPolicy {
  retryCount: number;
  retryDelayMs: number;
  onFailure: 'stop_workflow' | 'continue_next' | 'retry_then_stop';
}

export interface NotificationConfig {
  enabled: boolean;
  onFailure: boolean;
  onSuccess: boolean;
  chatId?: string;
}

export type DestinationDbType = 'mysql' | 'mssql' | 'postgresql' | 'sqlite';

export interface DataDestination {
  enabled: boolean;
  dbType: DestinationDbType;
  connectionString: string;
  tableName: string;
  autoCreateTable: boolean;
  validateSchema: boolean;
  columnMapping?: Record<string, string>;
  addTimestamp?: boolean;
  validated?: boolean;
}

export interface Job {
  id: string;
  name: string;
  pluginName: string;
  parameters: Record<string, unknown>;
  schedule?: ScheduleConfig;
  errorPolicy: ErrorPolicy;
  enabled: boolean;
  saveResults: boolean;
  notification?: NotificationConfig;
  dataDestination?: DataDestination;
  tags?: string[];
  group?: string;
  createdAt: string;
  updatedAt: string;
  lastRunAt?: string | null;
  lastRunStatus?: string | null;
}

export interface Execution {
  id: string;
  jobId: string;
  workflowExecutionId?: string;
  workflowStepIndex?: number;
  status: JobStatus;
  progress: number;
  progressMessage?: string;
  startTime?: string;
  endTime?: string;
  durationMs?: number;
  result?: Record<string, unknown>;
  error?: string;
  createdAt: string;
}

export interface LogEntry {
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
  timestamp: string;
  data?: Record<string, unknown>;
}

export interface WorkflowStep {
  id: string;
  pluginName: string;
  parameters: Record<string, unknown>;
  dependsOn: string[];
  errorPolicy: ErrorPolicy;
}

export interface Workflow {
  id: string;
  name: string;
  steps: WorkflowStep[];
  schedule?: ScheduleConfig;
  enabled: boolean;
  notification?: NotificationConfig;
  createdAt: string;
  updatedAt: string;
}

export interface SystemHealth {
  status: 'ok' | 'degraded' | 'error';
  uptime: number;
  workerPool: {
    size: number;
    busy: number;
    idle: number;
    queueDepth: number;
  };
  database: {
    sizeBytes: number;
    walSizeBytes: number;
  };
  memory: {
    rss: number;
    heapUsed: number;
    heapTotal: number;
  };
}

export interface PluginMetadata {
  name: string;
  version: string;
  description: string;
  runtime: 'node' | 'python';
  parameterSchema: Record<string, unknown>;
}

export function formatTimestamp(dateStr: string): string {
  const d = new Date(dateStr);
  return d.toLocaleString('ko-KR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}
