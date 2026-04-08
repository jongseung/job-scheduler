import { Server as SocketIOServer } from 'socket.io';
import type { Server as HttpServer } from 'http';
import type {
  JobProgressEvent,
  JobStatusChangeEvent,
  WorkflowStepChangeEvent,
  ExecutionLogEntry,
} from '@job-scheduler/core';

/**
 * Manages Socket.IO connections and broadcasts real-time events.
 */
export class SocketManager {
  private io: SocketIOServer | null = null;

  attach(httpServer: HttpServer): void {
    this.io = new SocketIOServer(httpServer, {
      cors: { origin: '*', methods: ['GET', 'POST'] },
      transports: ['websocket', 'polling'],
    });

    this.io.on('connection', (socket) => {
      // Clients can subscribe to specific job/workflow executions
      socket.on('subscribe:execution', (executionId: string) => {
        socket.join(`execution:${executionId}`);
      });

      socket.on('unsubscribe:execution', (executionId: string) => {
        socket.leave(`execution:${executionId}`);
      });

      socket.on('subscribe:workflow', (workflowExecutionId: string) => {
        socket.join(`workflow:${workflowExecutionId}`);
      });

      socket.on('unsubscribe:workflow', (workflowExecutionId: string) => {
        socket.leave(`workflow:${workflowExecutionId}`);
      });
    });
  }

  emitJobProgress(event: JobProgressEvent): void {
    this.io?.to(`execution:${event.executionId}`).emit('job:progress', event);
    this.io?.emit('job:progress', event); // Global broadcast for dashboard
  }

  emitJobStatusChange(event: JobStatusChangeEvent): void {
    this.io?.to(`execution:${event.executionId}`).emit('job:status-change', event);
    this.io?.emit('job:status-change', event);
  }

  emitWorkflowStepChange(event: WorkflowStepChangeEvent): void {
    this.io?.to(`workflow:${event.workflowExecutionId}`).emit('workflow:step-change', event);
    this.io?.emit('workflow:step-change', event);
  }

  emitLogEntry(entry: ExecutionLogEntry): void {
    this.io?.to(`execution:${entry.executionId}`).emit('execution:log-append', entry);
  }

  emitWorkerPoolUpdate(data: { busy: number; idle: number; queueDepth: number; size: number }): void {
    this.io?.emit('worker-pool:update', data);
  }

  async close(): Promise<void> {
    if (this.io) {
      this.io.disconnectSockets(true);
      await new Promise<void>((resolve) => this.io!.close(() => resolve()));
      this.io = null;
    }
  }
}
