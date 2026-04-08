/// <reference types="vite/client" />
import { useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';
import type { LogEntry } from '../api/client';

let sharedSocket: Socket | null = null;
let refCount = 0;

const SOCKET_URL = import.meta.env.DEV ? 'http://localhost:3000' : '/';

export function getSocket(): Socket {
  if (!sharedSocket) {
    sharedSocket = io(SOCKET_URL, {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionAttempts: 10,
    });
    sharedSocket.on('connect_error', (err) => {
      console.warn('[Socket.IO] Connection error:', err.message);
    });
  }
  return sharedSocket;
}

export function releaseSocket() {
  refCount--;
  if (refCount <= 0 && sharedSocket) {
    sharedSocket.disconnect();
    sharedSocket = null;
    refCount = 0;
  }
}

/**
 * Listens to real-time server events and invalidates TanStack Query caches.
 * Replaces polling (refetchInterval / setInterval) across all pages.
 */
export function useJobEvents(jobId?: string) {
  const queryClient = useQueryClient();

  useEffect(() => {
    const socket = getSocket();
    refCount++;

    // Job status changes (running/completed/failed) → refresh jobs, executions, dashboard
    const statusHandler = (event: { executionId: string; jobId: string; newStatus: string }) => {
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['executions'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      if (jobId && event.jobId === jobId) {
        void queryClient.invalidateQueries({ queryKey: ['jobs', jobId] });
        void queryClient.invalidateQueries({ queryKey: ['executions', jobId] });
      }
    };
    socket.on('job:status-change', statusHandler);

    // Progress updates → refresh execution detail
    const progressHandler = (event: { executionId: string; jobId: string }) => {
      if (jobId && event.jobId === jobId) {
        void queryClient.invalidateQueries({ queryKey: ['executions', jobId] });
      }
    };
    socket.on('job:progress', progressHandler);

    // Worker pool updates → refresh dashboard health
    const poolHandler = () => {
      void queryClient.invalidateQueries({ queryKey: ['dashboard', 'health'] });
    };
    socket.on('worker-pool:update', poolHandler);

    // Workflow step changes → refresh workflows
    const workflowHandler = () => {
      void queryClient.invalidateQueries({ queryKey: ['workflows'] });
    };
    socket.on('workflow:step-change', workflowHandler);

    if (jobId) {
      socket.emit('subscribe', { jobId });
    }

    return () => {
      socket.off('job:status-change', statusHandler);
      socket.off('job:progress', progressHandler);
      socket.off('worker-pool:update', poolHandler);
      socket.off('workflow:step-change', workflowHandler);
      if (jobId) {
        socket.emit('unsubscribe', { jobId });
      }
      releaseSocket();
    };
  }, [queryClient, jobId]);
}

const MAX_LOGS = 500;

export function useExecutionLogs(executionId: string | null) {
  const [logs, setLogs] = useState<LogEntry[]>([]);

  useEffect(() => {
    if (!executionId) {
      setLogs([]);
      return;
    }

    const socket = getSocket();
    socket.emit('subscribe:execution', executionId);

    const handler = (entry: LogEntry) => {
      setLogs((prev) => {
        const next = [...prev, entry];
        return next.length > MAX_LOGS ? next.slice(-MAX_LOGS) : next;
      });
    };
    socket.on('execution:log-append', handler);

    return () => {
      socket.off('execution:log-append', handler);
      socket.emit('unsubscribe:execution', executionId);
    };
  }, [executionId]);

  return logs;
}
