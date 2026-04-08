import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { Job, Execution, JobStatus, PluginMetadata } from '../api/client';
import { formatTimestamp } from '../api/client';
import StatusBadge from '../components/StatusBadge';
import LogViewer from '../components/LogViewer';
import JobForm from '../components/JobForm';
import Modal from '../components/Modal';
import { useJobEvents, useExecutionLogs } from '../hooks/useJobEvents';

interface JobStats {
  totalExecutions: number;
  successCount: number;
  failureCount: number;
  lastRunAt?: string;
  lastStatus?: string;
  avgDurationMs?: number;
}

function ConfigField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div style={{
        fontSize: '0.6875rem', fontWeight: 600, color: 'var(--fg-subtle)',
        textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '5px'
      }}>
        {label}
      </div>
      <div style={{ fontSize: '0.875rem', color: 'var(--fg)' }}>{children}</div>
    </div>
  );
}

export default function JobDetailPage() {
  const { jobId } = useParams<{ jobId: string }>();
  useJobEvents(jobId);
  const qc = useQueryClient();
  const navigate = useNavigate();

  const [showEdit, setShowEdit] = useState(false);

  const { data: plugins } = useQuery<PluginMetadata[]>({
    queryKey: ['plugins'],
    queryFn: () => api.get<PluginMetadata[]>('/plugins'),
  });

  const editMutation = useMutation({
    mutationFn: (data: Record<string, unknown>) => api.put<Job>(`/jobs/${jobId}`, data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['jobs', jobId] });
      void qc.invalidateQueries({ queryKey: ['jobs'] });
      setShowEdit(false);
    },
  });

  const [activeExecutionId, setActiveExecutionId] = useState<string | null>(null);
  const [completionBanner, setCompletionBanner] = useState<{
    status: 'completed' | 'failed';
    executionId: string;
    durationMs?: number;
    error?: string;
  } | null>(null);

  const { data: job, isLoading: jobLoading, error: jobError } = useQuery<Job>({
    queryKey: ['jobs', jobId],
    queryFn: () => api.get<Job>(`/jobs/${jobId}`),
    enabled: !!jobId,
  });

  const { data: stats } = useQuery<JobStats>({
    queryKey: ['jobs', jobId, 'stats'],
    queryFn: () => api.get<JobStats>(`/jobs/${jobId}/stats`),
    enabled: !!jobId,
  });

  const { data: executions } = useQuery<Execution[]>({
    queryKey: ['executions', jobId],
    queryFn: () => api.get<Execution[]>(`/jobs/${jobId}/executions?limit=10`),
    enabled: !!jobId,
  });

  const [activeExecution, setActiveExecution] = useState<Execution | null>(null);

  // Track active execution via the executions query (refreshed by Socket.IO)
  useEffect(() => {
    if (!activeExecutionId || !executions) return;
    const exec = executions.find((e) => e.id === activeExecutionId);
    if (!exec) return;
    setActiveExecution(exec);
    if (exec.status === 'completed' || exec.status === 'failed') {
      setCompletionBanner({
        status: exec.status,
        executionId: exec.id,
        durationMs: exec.durationMs,
        error: exec.error,
      });
      setActiveExecutionId(null);
    }
  }, [activeExecutionId, executions]);

  const runMutation = useMutation({
    mutationFn: () => api.post<{ executionId: string }>(`/jobs/${jobId}/run`),
    onSuccess: (result) => {
      setCompletionBanner(null);
      if (result?.executionId) {
        setActiveExecutionId(result.executionId);
      }
      void qc.invalidateQueries({ queryKey: ['executions', jobId] });
      void qc.invalidateQueries({ queryKey: ['jobs', jobId, 'stats'] });
    },
  });

  const cloneMutation = useMutation({
    mutationFn: () => api.post<Job>(`/jobs/${jobId}/clone`),
    onSuccess: (clonedJob) => {
      void qc.invalidateQueries({ queryKey: ['jobs'] });
      void navigate(`/jobs/${clonedJob.id}`);
    },
  });

  const runningExecution =
    (activeExecution && activeExecution.status === 'running' ? activeExecution : null) ??
    executions?.find((e) => e.status === 'running') ??
    null;

  const liveLogs = useExecutionLogs(runningExecution?.id ?? null);

  const isRunButtonDisabled =
    runMutation.isPending || !!activeExecutionId || !!runningExecution || !job?.enabled;

  if (jobLoading) return (
    <div style={{ padding: '32px', color: 'var(--fg-muted)', display: 'flex', alignItems: 'center', gap: 10 }}>
      <span className="spinner" />
      Loading job…
    </div>
  );
  if (jobError || !job) return (
    <div style={{ padding: '32px', color: 'var(--error)' }}>Job not found.</div>
  );

  return (
    <div>
      {/* Header */}
      <div style={{ marginBottom: '24px' }}>
        <Link to="/jobs" className="back-link" style={{ marginBottom: '12px', display: 'inline-flex' }}>
          ← Jobs
        </Link>
        <div className="page-header" style={{ marginTop: '10px', marginBottom: 0 }}>
          <div>
            <h1 className="page-title">{job.name}</h1>
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <StatusBadge status={job.enabled ? 'enabled' : 'disabled'} />
            <button className="btn btn-secondary" onClick={() => setShowEdit(true)}>
              Edit
            </button>
            <button
              className="btn btn-secondary"
              onClick={() => cloneMutation.mutate()}
              disabled={cloneMutation.isPending}
            >
              {cloneMutation.isPending ? 'Cloning…' : 'Clone'}
            </button>
            <button
              className="btn btn-primary"
              onClick={() => runMutation.mutate()}
              disabled={isRunButtonDisabled}
            >
              {runMutation.isPending
                ? 'Starting…'
                : activeExecutionId || runningExecution
                ? 'Running…'
                : 'Run Now'}
            </button>
          </div>
        </div>
      </div>

      {/* Completion banner */}
      {completionBanner && (
        <div
          className={completionBanner.status === 'completed' ? 'alert alert-success' : 'alert alert-error'}
          style={{ marginBottom: '16px', justifyContent: 'space-between', alignItems: 'flex-start' }}
        >
          <div>
            <div style={{ fontWeight: 700, marginBottom: '3px' }}>
              {completionBanner.status === 'completed'
                ? 'Execution completed successfully'
                : 'Execution failed'}
            </div>
            {completionBanner.status === 'completed' && completionBanner.durationMs !== undefined && (
              <div style={{ fontSize: '0.8125rem', opacity: 0.8 }}>
                Duration: {(completionBanner.durationMs / 1000).toFixed(1)}s
              </div>
            )}
            {completionBanner.status === 'failed' && completionBanner.error && (
              <div style={{ fontSize: '0.8125rem', opacity: 0.8 }}>{completionBanner.error}</div>
            )}
          </div>
          <button
            onClick={() => setCompletionBanner(null)}
            className="btn btn-ghost btn-icon"
            style={{ fontSize: '1.1rem', opacity: 0.6 }}
          >
            ×
          </button>
        </div>
      )}

      {/* Edit modal */}
      <Modal open={showEdit} onClose={() => setShowEdit(false)} title="Edit Job">
        <JobForm
          initialData={job}
          parameterSchema={plugins?.find((p) => p.name === job.pluginName)?.parameterSchema as { type: string; properties?: Record<string, { type: string; title?: string; description?: string; default?: unknown; enum?: unknown[]; minimum?: number; maximum?: number }>; required?: string[] } | undefined}
          plugins={(plugins ?? []).map((p) => ({ id: p.name, name: p.name }))}
          onPluginChange={() => {}}
          onSubmit={(data) => editMutation.mutate({
            name: data.name,
            pluginName: data.pluginName,
            parameters: data.parameters,
            schedule: data.schedule,
            tags: data.tags,
            group: data.group,
            notification: data.notification,
            saveResults: data.saveResults,
            dataDestination: data.dataDestination,
            errorPolicy: job.errorPolicy,
            enabled: job.enabled,
          })}
          onCancel={() => setShowEdit(false)}
          isLoading={editMutation.isPending}
        />
        {editMutation.isError && (
          <p style={{ color: 'var(--error)', fontSize: '0.8125rem', marginTop: '8px' }}>
            {(editMutation.error as Error).message}
          </p>
        )}
      </Modal>

      {/* Stats */}
      {stats && (
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginBottom: '16px' }}>
          <div className="stat-card" style={{ borderLeft: '3px solid var(--fg-subtle)' }}>
            <div className="stat-label">Total Runs</div>
            <div className="stat-value">{stats.totalExecutions}</div>
          </div>
          <div className="stat-card" style={{ borderLeft: '3px solid var(--success)' }}>
            <div className="stat-label">Succeeded</div>
            <div className="stat-value" style={{ color: 'var(--success)' }}>{stats.successCount}</div>
          </div>
          <div className="stat-card" style={{ borderLeft: '3px solid var(--error)' }}>
            <div className="stat-label">Failed</div>
            <div className="stat-value" style={{ color: 'var(--error)' }}>{stats.failureCount}</div>
          </div>
          {stats.avgDurationMs !== undefined && (
            <div className="stat-card" style={{ borderLeft: '3px solid var(--accent)' }}>
              <div className="stat-label">Avg Duration</div>
              <div className="stat-value">{(stats.avgDurationMs / 1000).toFixed(1)}s</div>
            </div>
          )}
        </div>
      )}

      {/* Configuration */}
      <div className="card" style={{ marginBottom: '16px' }}>
        <h2 style={{ fontSize: '0.9375rem', fontWeight: 700, marginBottom: '16px' }}>Configuration</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '16px' }}>
          <ConfigField label="Plugin">{job.pluginName}</ConfigField>
          <ConfigField label="Schedule">
            <span className="mono">
              {job.schedule
                ? job.schedule.type === 'cron'
                  ? job.schedule.cronExpression ?? '—'
                  : job.schedule.type
                : '—'}
            </span>
          </ConfigField>
          <ConfigField label="Created">
            {formatTimestamp(job.createdAt)}
          </ConfigField>
          <ConfigField label="Save Results">
            {job.saveResults !== false
              ? <span style={{ color: 'var(--success)' }}>Yes</span>
              : <span style={{ color: 'var(--fg-subtle)' }}>No</span>}
          </ConfigField>
          {stats?.lastRunAt && (
            <ConfigField label="Last Run">
              {formatTimestamp(stats.lastRunAt)}
            </ConfigField>
          )}
          {stats?.lastStatus && (
            <ConfigField label="Last Status">
              <StatusBadge status={stats.lastStatus as JobStatus} />
            </ConfigField>
          )}
          {job.group && (
            <ConfigField label="Group">{job.group}</ConfigField>
          )}
          {job.tags && job.tags.length > 0 && (
            <ConfigField label="Tags">
              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                {job.tags.map((t) => (
                  <span key={t} className="badge badge-info">{t}</span>
                ))}
              </div>
            </ConfigField>
          )}
          {job.notification?.enabled && (
            <ConfigField label="Notifications">
              <span style={{ fontSize: '0.8125rem' }}>
                {[
                  job.notification.onFailure && 'Failure',
                  job.notification.onSuccess && 'Success',
                ].filter(Boolean).join(' + ') || '—'}
              </span>
            </ConfigField>
          )}
          {job.dataDestination?.enabled && (
            <ConfigField label="Data Destination">
              <div style={{ fontSize: '0.8125rem' }}>
                {job.dataDestination.dbType.toUpperCase()} → {job.dataDestination.tableName}
              </div>
            </ConfigField>
          )}
        </div>

        {job.parameters && Object.keys(job.parameters).length > 0 && (
          <div style={{ marginTop: '16px', paddingTop: '16px', borderTop: '1px solid var(--border)' }}>
            <div style={{
              fontSize: '0.6875rem', fontWeight: 600, color: 'var(--fg-subtle)',
              textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '8px'
            }}>
              Parameters
            </div>
            <pre style={{
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-sm)',
              padding: '12px',
              fontSize: '0.8125rem',
              overflow: 'auto',
              margin: 0,
              fontFamily: "'JetBrains Mono', 'SF Mono', Menlo, monospace",
              color: 'var(--fg-muted)',
            }}>
              {JSON.stringify(job.parameters, null, 2)}
            </pre>
          </div>
        )}
      </div>

      {/* Active execution progress */}
      {runningExecution && (
        <div className="card" style={{
          marginBottom: '16px',
          borderColor: 'rgba(37,99,235,0.25)',
          background: 'var(--info-light)',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
            <span style={{ fontSize: '0.875rem', fontWeight: 700, color: 'var(--info)' }}>
              Execution in progress
            </span>
            <StatusBadge status={runningExecution.status} />
          </div>
          {runningExecution.progress !== undefined && (
            <div>
              <div style={{
                display: 'flex', justifyContent: 'space-between',
                marginBottom: '6px', fontSize: '0.75rem', color: 'var(--info)'
              }}>
                <span>Progress</span>
                <span style={{ fontVariantNumeric: 'tabular-nums' }}>{runningExecution.progress}%</span>
              </div>
              <div className="progress">
                <div
                  className="progress-fill"
                  style={{ width: `${runningExecution.progress}%` }}
                />
              </div>
            </div>
          )}
          {runningExecution.progressMessage && (
            <div style={{ marginTop: '8px', fontSize: '0.8125rem', color: 'var(--info)' }}>
              {runningExecution.progressMessage}
            </div>
          )}
          <div style={{ marginTop: '8px', fontSize: '0.75rem', color: 'var(--fg-subtle)' }}>
            ID: <span className="mono">{runningExecution.id.slice(0, 12)}…</span>
          </div>
        </div>
      )}

      {/* Live logs */}
      {runningExecution && (
        <div className="card" style={{ marginBottom: '16px' }}>
          <h2 style={{ fontSize: '0.9375rem', fontWeight: 700, marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            Live Logs
            <span style={{ fontSize: '0.75rem', fontWeight: 400, color: 'var(--fg-subtle)' }}>
              {liveLogs.length} {liveLogs.length === 1 ? 'entry' : 'entries'}
            </span>
          </h2>
          <LogViewer logs={liveLogs} autoScroll maxHeight="320px" />
        </div>
      )}

      {/* Execution history */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{
          padding: '16px 20px',
          borderBottom: '1px solid var(--border-subtle)',
        }}>
          <h2 style={{ fontSize: '0.9375rem', fontWeight: 700, margin: 0 }}>Execution History</h2>
        </div>

        {!executions || executions.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon">≡</div>
            <div className="empty-state-title">No executions yet</div>
            <div className="empty-state-desc">Run this job to see execution history here.</div>
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Started</th>
                <th>Duration</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {executions.map((exec) => (
                <tr key={exec.id}>
                  <td>
                    <span className="mono" style={{ color: 'var(--fg-muted)', fontSize: '0.75rem' }}>
                      {exec.id.slice(0, 12)}…
                    </span>
                    {exec.error && (
                      <div style={{ fontSize: '0.75rem', color: 'var(--error)', marginTop: '2px' }}>
                        {exec.error}
                      </div>
                    )}
                  </td>
                  <td style={{ color: 'var(--fg-muted)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                    {exec.startTime ? formatTimestamp(exec.startTime) : '—'}
                  </td>
                  <td style={{ color: 'var(--fg-muted)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                    {exec.durationMs ? `${(exec.durationMs / 1000).toFixed(1)}s` : '—'}
                  </td>
                  <td>
                    <StatusBadge status={exec.status} />
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    {exec.status === 'completed' && (
                      <Link
                        to={`/results/${exec.id}`}
                        style={{ fontSize: '0.75rem', color: 'var(--accent)', whiteSpace: 'nowrap' }}
                      >
                        View Results →
                      </Link>
                    )}
                    {exec.status === 'failed' && (
                      <button className="btn btn-outline btn-xs" onClick={() => runMutation.mutate()}>
                        Re-run
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
