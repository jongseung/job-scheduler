import { useEffect, useRef } from 'react';
import type { LogEntry } from '../api/client';

const LEVEL_COLORS: Record<LogEntry['level'], string> = {
  debug: '#9ca3af',
  info: '#d1d5db',
  warn: '#fbbf24',
  error: '#f87171',
};

interface Props {
  logs: LogEntry[];
  autoScroll?: boolean;
  maxHeight?: string;
}

export default function LogViewer({ logs, autoScroll = true, maxHeight = '400px' }: Props) {
  const bottomRef = useRef<HTMLDivElement>(null);

  const handleDownloadLogs = () => {
    const text = logs.map((l) => `[${l.timestamp}] [${l.level.toUpperCase()}] ${l.message}`).join('\n');
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'execution-logs.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    if (autoScroll && bottomRef.current) {
      bottomRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs, autoScroll]);

  const containerStyle = {
    background: '#0f172a',
    borderRadius: 'var(--radius-sm)',
    maxHeight,
    overflowY: 'auto' as const,
    padding: '12px',
    border: '1px solid rgba(255,255,255,0.06)',
  };

  if (logs.length === 0) {
    return (
      <div className="mono" style={{ ...containerStyle, color: '#64748b', padding: '16px' }}>
        No logs available.
      </div>
    );
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '4px' }}>
        <button
          onClick={handleDownloadLogs}
          className="btn btn-ghost btn-xs"
          style={{ fontSize: '0.75rem', color: 'var(--fg-muted)' }}
        >
          Download logs
        </button>
      </div>
    <div className="mono" style={containerStyle}>
      {logs.map((entry, i) => (
        <div key={i} style={{ display: 'flex', gap: '12px', marginBottom: '2px', lineHeight: '1.5' }}>
          <span style={{ color: '#475569', flexShrink: 0 }}>
            {new Date(entry.timestamp).toLocaleTimeString()}
          </span>
          <span
            style={{
              color: LEVEL_COLORS[entry.level],
              flexShrink: 0,
              width: '40px',
              textTransform: 'uppercase',
              fontSize: '0.6875rem',
            }}
          >
            {entry.level}
          </span>
          <span style={{ color: '#cbd5e1', wordBreak: 'break-all' }}>{entry.message}</span>
        </div>
      ))}
      <div ref={bottomRef} />
    </div>
    </div>
  );
}
