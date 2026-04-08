import { useState, useRef, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { Workflow, WorkflowStatus } from '../api/client';
import { formatTimestamp } from '../api/client';
import Modal from '../components/Modal';
import { useJobEvents } from '../hooks/useJobEvents';

interface WorkflowExecution {
  id: string;
  workflowId: string;
  status: WorkflowStatus;
  stepStatuses: Record<string, string>;
  startTime?: string;
  endTime?: string;
  durationMs?: number;
  createdAt: string;
  error?: string;
}

function statusBadgeClass(status: WorkflowStatus): string {
  switch (status) {
    case 'completed': return 'badge badge-success';
    case 'running': return 'badge badge-info';
    case 'failed': return 'badge badge-destructive';
    case 'partially_failed': return 'badge badge-warning';
    case 'pending': return 'badge badge-default';
    default: return 'badge badge-default';
  }
}

function StatusBadge({ status }: { status: WorkflowStatus }) {
  return (
    <span className={statusBadgeClass(status)}>
      {status === 'running' && <span className="badge-dot animate-pulse" />}
      {status.replace('_', ' ')}
    </span>
  );
}

function WorkflowCard({ wf }: { wf: Workflow }) {
  const qc = useQueryClient();
  const navigate = useNavigate();

  const toggleMutation = useMutation({
    mutationFn: ({ enabled }: { enabled: boolean }) =>
      api.put(`/workflows/${wf.id}`, { ...wf, enabled }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['workflows'] }),
  });
  const [activeExecutionId, setActiveExecutionId] = useState<string | null>(null);
  const [runBanner, setRunBanner] = useState<{
    status: 'running' | 'completed' | 'failed' | 'partially_failed';
    executionId: string;
    durationMs?: number;
    error?: string;
  } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  useJobEvents();

  const { data: executions } = useQuery<WorkflowExecution[]>({
    queryKey: ['workflows', wf.id, 'executions'],
    queryFn: () => api.get<WorkflowExecution[]>(`/workflows/${wf.id}/executions?limit=5`),
  });

  const latestExecution = executions?.[0];

  // Track active execution completion via query data (refreshed by Socket.IO)
  useEffect(() => {
    if (!activeExecutionId || !executions) return;
    const exec = executions.find((e) => e.id === activeExecutionId);
    if (!exec) return;
    if (exec.status === 'completed' || exec.status === 'failed' || exec.status === 'partially_failed') {
      setRunBanner({
        status: exec.status,
        executionId: exec.id,
        durationMs: exec.durationMs,
        error: exec.error,
      });
      setActiveExecutionId(null);
    }
  }, [activeExecutionId, executions]);

  const runMutation = useMutation({
    mutationFn: () => api.post<{ workflowExecutionId: string; status: string }>(`/workflows/${wf.id}/run`),
    onSuccess: (result) => {
      void qc.invalidateQueries({ queryKey: ['workflows', wf.id, 'executions'] });
      if (result?.workflowExecutionId) {
        setActiveExecutionId(result.workflowExecutionId);
        setRunBanner({ status: 'running', executionId: result.workflowExecutionId });
      }
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () => api.post(`/workflows/${wf.id}/cancel`),
    onSuccess: () => {
      setActiveExecutionId(null);
      void qc.invalidateQueries({ queryKey: ['workflows', wf.id, 'executions'] });
    },
  });

  const cloneMutation = useMutation({
    mutationFn: () => api.post<Workflow>(`/workflows/${wf.id}/clone`),
    onSuccess: (data) => {
      void qc.invalidateQueries({ queryKey: ['workflows'] });
      navigate(`/workflows/${data.id}`);
    },
  });

  const handleExport = async () => {
    try {
      const blob = await fetch(`/api/workflows/${wf.id}/export`, {
        headers: { 'X-API-Key': localStorage.getItem('job-scheduler-api-key') || '' },
      }).then((r) => r.blob());
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `workflow-${wf.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert('Export failed: ' + (err instanceof Error ? err.message : 'Unknown error'));
    }
  };

  const deleteMutation = useMutation({
    mutationFn: () => api.delete(`/workflows/${wf.id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['workflows'] });
    },
  });

  const isPolling = !!activeExecutionId;

  const bannerAlertClass = runBanner?.status === 'completed'
    ? 'alert alert-success'
    : runBanner?.status === 'failed' || runBanner?.status === 'partially_failed'
    ? 'alert alert-error'
    : 'alert alert-info';

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {/* Header: toggle + title + step count */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
        <label className="toggle" style={{ flexShrink: 0 }} onClick={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            checked={wf.enabled}
            disabled={toggleMutation.isPending}
            onChange={() => toggleMutation.mutate({ enabled: !wf.enabled })}
            aria-label={`${wf.enabled ? 'Disable' : 'Enable'} workflow "${wf.name}"`}
          />
          <span className="toggle-track" />
        </label>
        <Link
          to={`/workflows/${wf.id}`}
          style={{
            fontWeight: 700,
            fontSize: '0.9375rem',
            color: wf.enabled ? 'var(--fg)' : 'var(--text-muted)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            minWidth: 0,
          }}
          title={wf.name}
        >
          {wf.name}
        </Link>
        <span style={{
          marginLeft: 'auto',
          flexShrink: 0,
          fontSize: '0.75rem',
          color: 'var(--fg-subtle)',
          background: 'var(--bg-subtle, #f3f4f6)',
          border: '1px solid var(--border, #e5e7eb)',
          borderRadius: '4px',
          padding: '1px 7px',
        }}>
          {wf.steps.length} step{wf.steps.length !== 1 ? 's' : ''}
        </span>
      </div>

      {/* Meta: schedule + updated */}
      <div style={{ display: 'flex', gap: '12px', fontSize: '0.775rem', color: 'var(--fg-muted)', alignItems: 'center' }}>
        {wf.schedule?.cronExpression ? (
          <span className="mono" style={{ color: wf.enabled ? 'var(--fg-muted)' : 'var(--fg-subtle)' }}>
            {wf.schedule.cronExpression}
          </span>
        ) : wf.schedule ? (
          <span>{wf.schedule.type}</span>
        ) : (
          <span style={{ color: 'var(--fg-subtle)' }}>Manual</span>
        )}
        <span style={{ color: 'var(--fg-subtle)' }}>·</span>
        <span style={{ color: 'var(--fg-subtle)' }}>Updated {new Date(wf.updatedAt).toLocaleDateString()}</span>
      </div>

      {runBanner && (
        <div className={bannerAlertClass} style={{ marginBottom: 0 }}>
          {runBanner.status === 'running' && <span className="spinner" style={{ width: '12px', height: '12px', flexShrink: 0 }} />}
          <span>
            {runBanner.status === 'running' && 'Running...'}
            {runBanner.status === 'completed' && 'Completed successfully'}
            {(runBanner.status === 'failed' || runBanner.status === 'partially_failed') && (
              <>Failed{runBanner.error ? `: ${runBanner.error}` : ''}</>
            )}
          </span>
          {runBanner.status !== 'running' && runBanner.durationMs !== undefined && (
            <span style={{ opacity: 0.7 }}>({(runBanner.durationMs / 1000).toFixed(1)}s)</span>
          )}
          <button
            onClick={() => setRunBanner(null)}
            className="btn btn-ghost btn-xs"
            style={{ marginLeft: 'auto', padding: '0 4px' }}
          >
            ×
          </button>
        </div>
      )}

      {latestExecution && !runBanner && (
        <button
          onClick={() => setHistoryOpen(true)}
          className="btn btn-ghost btn-sm"
          style={{
            width: '100%',
            display: 'grid',
            gridTemplateColumns: 'auto 1fr auto',
            alignItems: 'center',
            gap: '6px',
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius-sm)',
            padding: '6px 10px',
            fontSize: '0.775rem',
          }}
        >
          <StatusBadge status={latestExecution.status} />
          <span style={{ color: 'var(--fg-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left' }}>
            {latestExecution.startTime ? formatTimestamp(latestExecution.startTime) : '—'}
            {latestExecution.durationMs != null && (
              <span style={{ color: 'var(--fg-subtle)' }}> ({(latestExecution.durationMs / 1000).toFixed(1)}s)</span>
            )}
          </span>
          <span style={{ color: 'var(--fg-subtle)', whiteSpace: 'nowrap' }}>
            History →
          </span>
        </button>
      )}

      <Modal open={historyOpen} onClose={() => setHistoryOpen(false)} title={`${wf.name} — Execution History`} width="520px">
        {executions && executions.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1px', background: 'var(--border, #e5e7eb)', borderRadius: 'var(--radius-sm)', overflow: 'hidden' }}>
            {executions.map((exec) => (
              <div
                key={exec.id}
                onClick={() => { setHistoryOpen(false); navigate(`/workflows/${wf.id}?executionId=${exec.id}`); }}
                style={{
                  padding: '10px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  fontSize: '0.8125rem',
                  background: 'var(--bg)',
                  cursor: 'pointer',
                }}
                onMouseEnter={(e) => { (e.currentTarget as HTMLDivElement).style.background = 'var(--bg-subtle, #f9fafb)'; }}
                onMouseLeave={(e) => { (e.currentTarget as HTMLDivElement).style.background = 'var(--bg)'; }}
              >
                <StatusBadge status={exec.status} />
                <span style={{ color: 'var(--fg-muted)' }}>
                  {exec.startTime ? formatTimestamp(exec.startTime) : formatTimestamp(exec.createdAt)}
                </span>
                {exec.durationMs != null && (
                  <span style={{ color: 'var(--fg-subtle)', marginLeft: 'auto' }}>{(exec.durationMs / 1000).toFixed(1)}s</span>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p style={{ color: 'var(--fg-muted)', textAlign: 'center', padding: '24px 0' }}>No executions yet.</p>
        )}
      </Modal>

      {runMutation.isError && (
        <div className="alert alert-error" style={{ marginBottom: 0 }}>
          Run failed: {(runMutation.error as Error).message}
        </div>
      )}

      <div style={{ display: 'flex', gap: '8px', marginTop: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          onClick={() => runMutation.mutate()}
          disabled={runMutation.isPending || isPolling}
          className="btn btn-primary btn-sm"
        >
          {runMutation.isPending ? 'Starting...' : isPolling ? 'Running...' : 'Run'}
        </button>
        {activeExecutionId && (
          <button
            onClick={() => cancelMutation.mutate()}
            disabled={cancelMutation.isPending}
            className="btn btn-destructive btn-sm"
          >
            {cancelMutation.isPending ? 'Cancelling...' : 'Cancel'}
          </button>
        )}
        <Link to={`/workflows/${wf.id}`} className="btn btn-outline btn-sm">
          Edit
        </Link>
        <button
          onClick={() => cloneMutation.mutate()}
          disabled={cloneMutation.isPending}
          className="btn btn-outline btn-sm"
        >
          {cloneMutation.isPending ? 'Cloning...' : 'Clone'}
        </button>
        <button
          onClick={() => { void handleExport(); }}
          className="btn btn-outline btn-sm"
        >
          Export
        </button>
        <button
          onClick={() => {
            if (confirm(`Delete workflow "${wf.name}"?`)) {
              deleteMutation.mutate();
            }
          }}
          disabled={deleteMutation.isPending}
          className="btn btn-destructive btn-xs"
          style={{ marginLeft: 'auto' }}
        >
          Delete
        </button>
      </div>
    </div>
  );
}

export default function WorkflowListPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const importInputRef = useRef<HTMLInputElement>(null);

  const { data: workflows, isLoading, error } = useQuery<Workflow[]>({
    queryKey: ['workflows'],
    queryFn: () => api.get<Workflow[]>('/workflows'),
  });

  const importMutation = useMutation({
    mutationFn: (payload: unknown) => api.post<Workflow>('/workflows/import', payload),
    onSuccess: (data) => {
      void qc.invalidateQueries({ queryKey: ['workflows'] });
      navigate(`/workflows/${data.id}`);
    },
  });

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const json = JSON.parse(ev.target?.result as string) as { name?: unknown; steps?: unknown };
        if (!json.name || !Array.isArray(json.steps) || json.steps.length === 0) {
          alert('Invalid workflow file: must contain name and at least one step');
          return;
        }
        importMutation.mutate(json);
      } catch {
        alert('Invalid JSON file');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div >
      <div className="page-header">
        <div>
          <h1 className="page-title">Workflows</h1>
          <p className="page-subtitle">
            {isLoading ? 'Loading...' : workflows ? `${workflows.length} workflow${workflows.length !== 1 ? 's' : ''}` : ''}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <button
            onClick={() => importInputRef.current?.click()}
            disabled={importMutation.isPending}
            className="btn btn-secondary"
          >
            {importMutation.isPending ? 'Importing...' : 'Import Workflow'}
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={handleImportFile}
          />
          <button onClick={() => navigate('/workflows/new')} className="btn btn-primary">
            + New Workflow
          </button>
        </div>
      </div>

      {importMutation.isError && (
        <div className="alert alert-error">
          Import failed: {(importMutation.error as Error).message}
        </div>
      )}

      {isLoading && (
        <div className="empty-state">
          <div className="spinner" style={{ margin: '0 auto 12px' }} />
          <p className="empty-state-desc">Loading workflows...</p>
        </div>
      )}

      {error && (
        <div className="alert alert-error">
          Failed to load workflows: {(error as Error).message}
        </div>
      )}

      {workflows && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: '16px' }}>
          {workflows.length === 0 ? (
            <div className="card" style={{ gridColumn: '1 / -1' }}>
              <div className="empty-state">
                <div className="empty-state-title">No workflows yet</div>
                <div className="empty-state-desc">Create your first workflow to get started.</div>
                <button onClick={() => navigate('/workflows/new')} className="btn btn-primary" style={{ marginTop: '16px' }}>
                  + New Workflow
                </button>
              </div>
            </div>
          ) : (
            workflows.map((wf) => <WorkflowCard key={wf.id} wf={wf} />)
          )}
        </div>
      )}
    </div>
  );
}
