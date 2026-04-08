import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { Execution, Job } from '../api/client';
import { formatTimestamp } from '../api/client';
import StatusBadge from '../components/StatusBadge';
import { useJobEvents } from '../hooks/useJobEvents';

const PAGE_SIZE = 20;

export default function ExecutionListPage() {
  useJobEvents();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const { data: jobs } = useQuery<Job[]>({ queryKey: ['jobs'], queryFn: () => api.get<Job[]>('/jobs') });
  const jobNameMap = new Map((jobs ?? []).map((j) => [j.id, j.name]));

  const rerunMutation = useMutation({
    mutationFn: (jobId: string) => api.post<{ executionId: string }>(`/jobs/${jobId}/run`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['executions'] });
    },
  });

  const { data, isLoading, error, refetch } = useQuery<{ data: Execution[]; total: number }>({
    queryKey: ['executions', page, statusFilter],
    queryFn: () => {
      const limit = PAGE_SIZE;
      const offset = (page - 1) * PAGE_SIZE;
      const params = new URLSearchParams({
        limit: String(limit),
        offset: String(offset),
      });
      if (statusFilter) params.set('status', statusFilter);
      return api.get<{ data: Execution[]; total: number }>(`/executions?${params.toString()}`);
    },
  });

  const totalPages = data ? Math.ceil(data.total / PAGE_SIZE) : 1;

  const handleExportCSV = () => {
    if (!data?.data?.length) return;
    const headers = ['Job', 'Status', 'Started', 'Completed', 'Duration'];
    const rows = data.data.map((e) => [
      jobNameMap.get(e.jobId) ?? e.jobId,
      e.status,
      e.startTime ?? '',
      e.endTime ?? '',
      e.durationMs ? `${(e.durationMs / 1000).toFixed(1)}s` : '',
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.map((c) => `"${c}"`).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `executions-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div >
      <div className="page-header">
        <div>
          <h1 className="page-title">Executions</h1>
          <p className="page-subtitle">
            {isLoading ? 'Loading...' : data ? `${data.total} total execution${data.total !== 1 ? 's' : ''}` : ''}
          </p>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={handleExportCSV} disabled={!data?.data?.length}>
          Export CSV
        </button>
      </div>

      <div style={{ marginBottom: '16px', display: 'flex', gap: '12px', alignItems: 'center' }}>
        <select
          className="select"
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
          style={{ width: 'auto' }}
        >
          <option value="">All statuses</option>
          <option value="pending">Pending</option>
          <option value="queued">Queued</option>
          <option value="running">Running</option>
          <option value="completed">Completed</option>
          <option value="failed">Failed</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>

      {isLoading && (
        <div className="empty-state">
          <div className="spinner" style={{ margin: '0 auto 12px' }} />
          <p className="empty-state-desc">Loading executions...</p>
        </div>
      )}

      {error && (
        <div className="alert alert-error">
          Failed to load executions.{' '}
          <button onClick={() => void refetch()} className="btn btn-outline btn-sm" style={{ marginLeft: '8px' }}>
            Retry
          </button>
        </div>
      )}

      {data && (
        <>
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            {data.data.length === 0 ? (
              <div className="empty-state">
                <div className="empty-state-title">No executions found</div>
                <div className="empty-state-desc">
                  {statusFilter ? 'Try changing the status filter.' : 'Run a job to see executions here.'}
                </div>
              </div>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Job</th>
                    <th>Status</th>
                    <th>Started</th>
                    <th>Completed</th>
                    <th>Duration</th>
                    <th>Results</th>
                  </tr>
                </thead>
                <tbody>
                  {data.data.map((exec: Execution) => (
                    <tr key={exec.id}>
                      <td>
                        {jobNameMap.has(exec.jobId) ? (
                          <Link to={`/jobs/${exec.jobId}`}>{jobNameMap.get(exec.jobId)}</Link>
                        ) : (
                          <span style={{ fontWeight: 500 }}>{exec.jobId}</span>
                        )}
                        {exec.workflowExecutionId && (
                          <span className="badge badge-default" style={{ marginLeft: '6px', fontSize: '0.6rem' }}>workflow step</span>
                        )}
                        <div className="mono" style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                          {exec.id}
                        </div>
                        {exec.status === 'failed' && exec.error && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--danger)', marginTop: '4px', lineHeight: 1.4 }}>
                            {exec.error.length > 120 ? exec.error.slice(0, 120) + '...' : exec.error}
                          </div>
                        )}
                      </td>
                      <td>
                        <StatusBadge status={exec.status} />
                        {exec.status === 'running' && exec.progress !== undefined && (
                          <div style={{ marginTop: '6px', width: '80px' }}>
                            <div className="progress">
                              <div className="progress-fill" style={{ width: `${exec.progress}%` }} />
                            </div>
                          </div>
                        )}
                      </td>
                      <td style={{ color: 'var(--fg-muted)', fontSize: '0.8rem' }}>
                        {exec.startTime ? formatTimestamp(exec.startTime) : '—'}
                      </td>
                      <td style={{ color: 'var(--fg-muted)', fontSize: '0.8rem' }}>
                        {exec.endTime ? formatTimestamp(exec.endTime) : '—'}
                      </td>
                      <td style={{ color: 'var(--fg-muted)', fontSize: '0.8rem' }}>
                        {exec.durationMs
                          ? `${(exec.durationMs / 1000).toFixed(1)}s`
                          : exec.status === 'running' ? 'Running...' : '—'}
                      </td>
                      <td>
                        {exec.status === 'completed' && (
                          <Link to={`/results/${exec.id}`} style={{ fontSize: '0.8rem' }}>
                            View Results
                          </Link>
                        )}
                        {exec.status === 'failed' && (
                          <button
                            className="btn btn-outline btn-xs"
                            onClick={() => rerunMutation.mutate(exec.jobId)}
                            disabled={rerunMutation.isPending}
                          >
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

          {totalPages > 1 && (
            <div style={{ display: 'flex', justifyContent: 'center', gap: '8px', marginTop: '20px', alignItems: 'center' }}>
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}
                className="btn btn-outline btn-sm"
              >
                Previous
              </button>
              <span style={{ fontSize: '0.8125rem', color: 'var(--fg-muted)' }}>
                Page {page} of {totalPages}
              </span>
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className="btn btn-outline btn-sm"
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
