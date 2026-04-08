import { spawn, type ChildProcess } from 'child_process';
import path from 'path';
import readline from 'readline';
import type { PluginResult, PythonStdoutMessage, ExecutionLogEntry } from '@job-scheduler/core';

export interface PythonRunnerCallbacks {
  onProgress: (percent: number, message?: string) => void;
  onLog: (entry: ExecutionLogEntry) => void;
  onCompleted: (result: PluginResult) => void;
  onError: (error: string, stack?: string) => void;
}

let pythonCommand: string | null = null;

/**
 * Auto-detect available Python command (python3 or python).
 */
export async function detectPythonCommand(): Promise<string> {
  if (pythonCommand) return pythonCommand;

  for (const cmd of ['python3', 'python']) {
    try {
      const proc = spawn(cmd, ['--version'], { stdio: 'pipe' });
      const result = await new Promise<boolean>((resolve) => {
        proc.on('close', (code) => resolve(code === 0));
        proc.on('error', () => resolve(false));
      });
      if (result) {
        pythonCommand = cmd;
        return cmd;
      }
    } catch {
      continue;
    }
  }
  throw new Error('Python not found. Install Python 3.9+ and ensure it is on PATH.');
}

/**
 * Runs a Python plugin script as a child process.
 * Communication via stdin (params) and stdout (JSON lines).
 */
export class PythonRunner {
  private proc: ChildProcess | null = null;
  private killed = false;

  constructor(
    private entrypoint: string,
    private pluginDir: string,
    private pythonSdkPath: string,
  ) {}

  async execute(
    executionId: string,
    params: Record<string, unknown>,
    input: PluginResult | null,
    callbacks: PythonRunnerCallbacks,
    signal?: AbortSignal,
  ): Promise<PluginResult> {
    const cmd = await detectPythonCommand();

    return new Promise<PluginResult>((resolve, reject) => {
      let resultReceived = false;

      // Set PYTHONPATH to include our SDK
      const env = {
        ...process.env,
        PYTHONPATH: [this.pythonSdkPath, this.pluginDir, process.env.PYTHONPATH]
          .filter(Boolean)
          .join(path.delimiter),
      };

      this.proc = spawn(cmd, [this.entrypoint], {
        cwd: process.cwd(), // Use project root so relative paths like ./data/ are predictable
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      // Handle abort signal
      if (signal) {
        const onAbort = () => {
          this.kill();
          reject(new Error('Job aborted'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
        this.proc.on('close', () => signal.removeEventListener('abort', onAbort));
      }

      // Parse stdout JSON lines
      const rl = readline.createInterface({ input: this.proc.stdout! });
      rl.on('line', (line) => {
        try {
          const msg: PythonStdoutMessage = JSON.parse(line);
          switch (msg.type) {
            case 'progress':
              callbacks.onProgress(msg.percent, msg.message);
              break;
            case 'log':
              callbacks.onLog({
                executionId,
                level: msg.level,
                message: msg.message,
                timestamp: new Date().toISOString(),
                data: msg.data,
              });
              break;
            case 'result':
              resultReceived = true;
              const result: PluginResult = {
                data: msg.data,
                filePath: msg.filePath,
                metadata: msg.metadata,
              };
              callbacks.onCompleted(result);
              resolve(result);
              break;
            case 'error':
              callbacks.onError(msg.error, msg.stack);
              reject(new Error(msg.error));
              break;
          }
        } catch {
          // Non-JSON line — treat as info log
          callbacks.onLog({
            executionId,
            level: 'info',
            message: line,
            timestamp: new Date().toISOString(),
          });
        }
      });

      // Capture stderr as error log
      let stderr = '';
      this.proc.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });

      this.proc.on('close', (code) => {
        if (this.killed) return; // Already handled
        if (!resultReceived) {
          if (code !== 0) {
            const errorMsg = stderr.trim() || `Python process exited with code ${code}`;
            callbacks.onError(errorMsg);
            reject(new Error(errorMsg));
          } else {
            // Process exited 0 but no result emitted
            const defaultResult: PluginResult = {
              metadata: { sizeBytes: 0 },
            };
            callbacks.onCompleted(defaultResult);
            resolve(defaultResult);
          }
        }
      });

      this.proc.on('error', (err) => {
        callbacks.onError(err.message);
        reject(err);
      });

      // Send params + input via stdin, then close stdin
      const payload = JSON.stringify({ params, input });
      this.proc.stdin!.write(payload, () => {
        this.proc!.stdin!.end();
      });
    });
  }

  kill(): void {
    this.killed = true;
    if (this.proc && !this.proc.killed) {
      this.proc.kill();
    }
  }

  cancel(): void {
    this.kill();
  }
}
