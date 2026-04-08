/**
 * Plugin interface contract for job type implementations.
 *
 * Developers implement this interface to create new job types.
 * The scheduler loads plugins dynamically and operators configure
 * parameters via the web UI.
 */

import type { PluginResult } from './types';

export interface PluginParameterSchema {
  type: 'object';
  properties: Record<string, PluginParameterField>;
  required?: string[];
}

export interface PluginParameterField {
  type: 'string' | 'number' | 'boolean' | 'array' | 'object';
  title?: string;
  description?: string;
  default?: unknown;
  enum?: unknown[];
  items?: PluginParameterField;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
}

export interface PluginMetadata {
  name: string;
  version: string;
  description: string;
  parameterSchema: PluginParameterSchema;
}

export interface PluginConfig {
  dataDir: string;
  tempDir: string;
}

export interface PluginLogger {
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
  debug(message: string, data?: Record<string, unknown>): void;
}

export interface PluginContext {
  logger: PluginLogger;
  reportProgress: (percent: number, message?: string) => void;
  input: PluginResult | null;
  signal: AbortSignal;
  tempDir: string;
}

export interface ValidationResult {
  valid: boolean;
  errors?: string[];
}

/**
 * The plugin interface that all job type plugins must implement.
 *
 * Required methods: metadata(), execute()
 * Optional lifecycle: initialize(), cleanup(), validateParams()
 */
export interface JobPlugin {
  metadata(): PluginMetadata;

  initialize?(config: PluginConfig): Promise<void>;

  execute(params: Record<string, unknown>, context: PluginContext): Promise<PluginResult>;

  validateParams?(params: Record<string, unknown>): ValidationResult;

  cleanup?(): Promise<void>;
}
