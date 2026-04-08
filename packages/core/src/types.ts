/**
 * Core domain types for the Job Scheduler & Workflow Service.
 * Shared across all packages (server, plugins, dashboard).
 */

// ─── Job ────────────────────────────────────────────────────────────────────

export type JobStatus = 'pending' | 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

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
  validated?: boolean; // Set to true after first successful write
}

export interface NotificationConfig {
  enabled: boolean;
  onFailure: boolean;
  onSuccess: boolean;
  /** 수신자 ID 또는 Chat ID */
  chatId?: string;
}

export interface JobDefinition {
  id: string;
  name: string;
  pluginName: string;
  parameters: Record<string, unknown>;
  schedule?: ScheduleConfig;
  errorPolicy: ErrorPolicy;
  enabled: boolean;
  saveResults: boolean;
  notification?: NotificationConfig;
  tags?: string[];
  group?: string;
  dataDestination?: DataDestination;
  createdAt: string;
  updatedAt: string;
}

export interface JobExecution {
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
  result?: PluginResult;
  error?: string;
  createdAt: string;
}

// ─── Workflow ───────────────────────────────────────────────────────────────

export type WorkflowStatus = 'pending' | 'running' | 'completed' | 'failed' | 'partially_failed';

export interface WorkflowDefinition {
  id: string;
  name: string;
  steps: WorkflowStep[];
  schedule?: ScheduleConfig;
  enabled: boolean;
  notification?: NotificationConfig;
  inputSchema?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowStep {
  id: string;
  pluginName: string;
  parameters: Record<string, unknown>;
  dependsOn: string[];
  inputMapping?: DataMapping;
  errorPolicy: ErrorPolicy;
}

export interface DataMapping {
  fromStepId: string;
  mappings: Record<string, string>;
}

export interface WorkflowExecution {
  id: string;
  workflowId: string;
  status: WorkflowStatus;
  stepStatuses: Record<string, JobStatus>;
  startTime?: string;
  endTime?: string;
  durationMs?: number;
  inputParams?: Record<string, unknown>;
  createdAt: string;
}

// ─── Schedule ───────────────────────────────────────────────────────────────

export interface ScheduleConfig {
  type: 'cron' | 'once' | 'manual';
  cronExpression?: string;
  runAt?: string;
  timezone?: string;
  skipIfRunning?: boolean; // Don't start if previous execution is still running
}

// ─── Error Policy ───────────────────────────────────────────────────────────

export type OnFailureAction = 'stop_workflow' | 'continue_next' | 'retry_then_stop';

export interface ErrorPolicy {
  retryCount: number;
  retryDelayMs: number;
  onFailure: OnFailureAction;
  timeoutMs?: number; // Optional job timeout in milliseconds
}

export const DEFAULT_ERROR_POLICY: ErrorPolicy = {
  retryCount: 0,
  retryDelayMs: 1000,
  onFailure: 'stop_workflow',
};

// ─── Plugin ─────────────────────────────────────────────────────────────────

export interface PluginResult {
  data?: Record<string, unknown>;
  filePath?: string;
  metadata: PluginResultMetadata;
}

export interface PluginResultMetadata {
  rowCount?: number;
  sizeBytes: number;
  mimeType?: string;
}

export const MAX_INLINE_DATA_BYTES = 1_048_576; // 1MB

// ─── Real-time Events ───────────────────────────────────────────────────────

export interface JobProgressEvent {
  executionId: string;
  jobId: string;
  progress: number;
  message?: string;
}

export interface JobStatusChangeEvent {
  executionId: string;
  jobId: string;
  oldStatus: JobStatus;
  newStatus: JobStatus;
}

export interface WorkflowStepChangeEvent {
  workflowExecutionId: string;
  stepId: string;
  status: JobStatus;
}

export interface ExecutionLogEntry {
  executionId: string;
  level: 'info' | 'warn' | 'error' | 'debug';
  message: string;
  timestamp: string;
  data?: Record<string, unknown>;
}

// ─── Plugin Runtime ─────────────────────────────────────────────────────────

export type PluginRuntime = 'node' | 'python';

export interface PythonPluginManifest {
  name: string;
  version: string;
  description: string;
  runtime: 'python';
  entrypoint: string;
  parameterSchema: Record<string, unknown>;
}

// ─── IPC Messages (Worker <-> Pool) ─────────────────────────────────────────

export type WorkerMessage =
  | { type: 'execute'; executionId: string; pluginName: string; params: Record<string, unknown>; input?: PluginResult }
  | { type: 'cancel'; executionId: string }
  | { type: 'shutdown' }
  | { type: 'ping' };

export type WorkerResponse =
  | { type: 'progress'; executionId: string; percent: number; message?: string }
  | { type: 'log'; executionId: string; level: ExecutionLogEntry['level']; message: string; data?: Record<string, unknown> }
  | { type: 'completed'; executionId: string; result: PluginResult }
  | { type: 'error'; executionId: string; error: string; stack?: string }
  | { type: 'pong' }
  | { type: 'ready' };

// stdout JSON line protocol for Python plugins (same shape as WorkerResponse minus pong/ready)
export type PythonStdoutMessage =
  | { type: 'progress'; percent: number; message?: string }
  | { type: 'log'; level: ExecutionLogEntry['level']; message: string; data?: Record<string, unknown> }
  | { type: 'result'; data?: Record<string, unknown>; filePath?: string; metadata: PluginResultMetadata }
  | { type: 'error'; error: string; stack?: string };

// ─── Configuration ──────────────────────────────────────────────────────────

export interface EnvironmentVariable {
  key: string;
  value: string;
  isSecret: boolean;
}

export interface AppConfig {
  port: number;
  host: string;
  workerPoolSize: number;
  workerRecycleAfter: number;
  workerMemoryLimitMB: number;
  jobQueueMaxDepth: number;
  dataDir: string;
  logRetentionDays: number;
  dataRetentionDays: number;
  apiKey?: string; // Optional — if not set, auth is disabled
  notificationApiUrl?: string; // Internal messaging API URL (configured by admin)
  scheduler: {
    missedJobDetection: boolean;
  };
  environmentVariables?: EnvironmentVariable[];
}

export const DEFAULT_CONFIG: AppConfig = {
  port: 3000,
  host: '0.0.0.0',
  workerPoolSize: 10,
  workerRecycleAfter: 100,
  workerMemoryLimitMB: 512,
  jobQueueMaxDepth: 100,
  dataDir: './data',
  logRetentionDays: 30,
  dataRetentionDays: 7,
  scheduler: {
    missedJobDetection: true,
  },
};

// ─── Health ─────────────────────────────────────────────────────────────────

export interface HealthStatus {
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
