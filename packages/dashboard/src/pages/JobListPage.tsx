import { useState, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { Job, PluginMetadata, Execution } from '../api/client';
import { friendlyError } from '../api/client';
import JobForm from '../components/JobForm';
import Modal from '../components/Modal';
import { useJobEvents, getSocket, releaseSocket } from '../hooks/useJobEvents';
import { formatTimestamp } from '../api/client';

interface RunBanner {
  jobId: string;
  jobName: string;
  executionId: string;
  status: 'running' | 'completed' | 'failed' | 'cloned';
  error?: string;
}

export default function JobListPage() {
  useJobEvents();
  const qc = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [selectedPluginName, setSelectedPluginName] = useState<string>('');
  const [activeExecutionByJob, setActiveExecutionByJob] = useState<Record<string, string>>({});
  const [completedExecutionByJob, setCompletedExecutionByJob] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<RunBanner | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');
  const [groupFilter, setGroupFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const refCountRef = useRef(0);

  const { data: jobs, isLoading, error, refetch } = useQuery<Job[]>({
    queryKey: ['jobs'],
    queryFn: () => api.get<Job[]>('/jobs'),
  });

  const { data: plugins } = useQuery<PluginMetadata[]>({
    queryKey: ['plugins'],
    queryFn: () => api.get<PluginMetadata[]>('/plugins'),
  });

  // Listen to Socket.IO status changes for tracked executions (replaces setInterval polling)
  useEffect(() => {
    const entries = Object.entries(activeExecutionByJob);
    if (entries.length === 0) return;

    const socket = getSocket();
    refCountRef.current++;

    const handler = async (event: { executionId: string; jobId: string; newStatus: string }) => {
      const execId = activeExecutionByJob[event.jobId];
      if (!execId) return;
      if (event.newStatus === 'completed' || event.newStatus === 'failed') {
        try {
          const exec = await api.get<Execution>(`/executions/${execId}`);
          const job = jobs?.find((j) => j.id === event.jobId);
          setBanner({
            jobId: event.jobId,
            jobName: job?.name ?? event.jobId,
            executionId: exec.id,
            status: exec.status as 'completed' | 'failed',
            error: exec.error,
          });
          setActiveExecutionByJob((prev) => {
            const next = { ...prev };
            delete next[event.jobId];
            return next;
          });
          if (exec.status === 'completed') {
            setCompletedExecutionByJob((prev) => ({ ...prev, [event.jobId]: exec.id }));
          }
        } catch {
          // ignore fetch errors
        }
      }
    };
    socket.on('job:status-change', handler);

    return () => {
      socket.off('job:status-change', handler);
      refCountRef.current--;
      if (refCountRef.current <= 0) releaseSocket();
    };
  }, [activeExecutionByJob, jobs]);

  const createMutation = useMutation({
    mutationFn: (data: Omit<Job, 'id' | 'createdAt' | 'updatedAt'>) =>
      api.post<Job>('/jobs', data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['jobs'] });
      setShowCreate(false);
      setSelectedPluginName('');
    },
  });

  const runMutation = useMutation({
    mutationFn: (jobId: string) =>
      api.post<{ executionId: string }>(`/jobs/${jobId}/run`),
    onSuccess: (result, jobId) => {
      void qc.invalidateQueries({ queryKey: ['executions'] });
      if (result?.executionId) {
        setActiveExecutionByJob((prev) => ({ ...prev, [jobId]: result.executionId }));
        const job = jobs?.find((j) => j.id === jobId);
        setBanner({
          jobId,
          jobName: job?.name ?? jobId,
          executionId: result.executionId,
          status: 'running',
        });
      }
    },
  });

  const toggleMutation = useMutation({
    mutationFn: ({ jobId, enabled }: { jobId: string; enabled: boolean }) =>
      api.patch(`/jobs/${jobId}`, { enabled }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['jobs'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (jobId: string) => api.delete<void>(`/jobs/${jobId}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['jobs'] });
      setConfirmDeleteId(null);
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (jobId: string) => {
      const execId = activeExecutionByJob[jobId];
      return api.post<void>(`/jobs/${jobId}/cancel`, { executionId: execId });
    },
    onSuccess: (_result, jobId) => {
      setActiveExecutionByJob((prev) => {
        const next = { ...prev };
        delete next[jobId];
        return next;
      });
      void qc.invalidateQueries({ queryKey: ['jobs'] });
      void qc.invalidateQueries({ queryKey: ['executions'] });
    },
  });

  const cloneMutation = useMutation({
    mutationFn: (jobId: string) => api.post<Job>(`/jobs/${jobId}/clone`),
    onSuccess: (clonedJob) => {
      void qc.invalidateQueries({ queryKey: ['jobs'] });
      setBanner({
        jobId: clonedJob.id,
        jobName: clonedJob.name,
        executionId: clonedJob.id,
        status: 'cloned',
      });
    },
  });

  const pluginOptions = (plugins ?? []).map((p) => ({ id: p.name, name: p.name }));

  const bannerClass =
    banner?.status === 'completed' || banner?.status === 'cloned'
      ? 'alert alert-success'
      : banner?.status === 'failed'
      ? 'alert alert-error'
      : 'alert alert-info';

  const allGroups = Array.from(new Set((jobs ?? []).map((j) => j.group).filter(Boolean))) as string[];

  function tagColor(tag: string): { bg: string; color: string } {
    let hash = 0;
    for (let i = 0; i < tag.length; i++) hash = tag.charCodeAt(i) + ((hash << 5) - hash);
    const palettes: { bg: string; color: string }[] = [
      { bg: '#dbeafe', color: '#1e40af' },
      { bg: '#dcfce7', color: '#166534' },
      { bg: '#fef9c3', color: '#854d0e' },
      { bg: '#fce7f3', color: '#9d174d' },
      { bg: '#ede9fe', color: '#5b21b6' },
      { bg: '#ffedd5', color: '#9a3412' },
      { bg: '#cffafe', color: '#155e75' },
    ];
    return palettes[Math.abs(hash) % palettes.length];
  }

  const filteredJobs = (jobs ?? []).filter((job) => {
    if (searchText.trim()) {
      const q = searchText.toLowerCase();
      if (!job.name.toLowerCase().includes(q) && !job.pluginName.toLowerCase().includes(q)) return false;
    }
    if (groupFilter && job.group !== groupFilter) return false;
    if (tagFilter && !(job.tags ?? []).includes(tagFilter)) return false;
    return true;
  });

  return (
    <div>
      <div className="page-header" style={{ marginBottom: '24px' }}>
        <div>
          <h1 className="page-title">Jobs</h1>
          <p className="page-subtitle">
            {isLoading ? 'Loading...' : jobs ? `${jobs.length} job${jobs.length !== 1 ? 's' : ''}` : ''}
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowCreate(true)}>
          + New Job
        </button>
      </div>

      {/* Run status banner */}
      {banner && (
        <div className={bannerClass}>
          <span style={{ flex: 1 }}>
            {banner.status === 'running' && (
              <>Job &quot;{banner.jobName}&quot; started — execution{' '}
                <span className="mono">{banner.executionId.slice(0, 8)}…</span>
              </>
            )}
            {banner.status === 'completed' && (
              <>Job &quot;{banner.jobName}&quot; completed — execution{' '}
                <span className="mono">{banner.executionId.slice(0, 8)}…</span>
              </>
            )}
            {banner.status === 'failed' && (
              <>Job &quot;{banner.jobName}&quot; failed — {banner.error ?? 'execution failed'}</>
            )}
            {banner.status === 'cloned' && (
              <>Job cloned: &quot;{banner.jobName}&quot;</>
            )}
          </span>
          <button
            onClick={() => setBanner(null)}
            className="btn btn-ghost btn-icon"
            style={{ fontSize: '1.1rem', lineHeight: 1, padding: '2px 4px', marginLeft: 'auto' }}
          >
            ×
          </button>
        </div>
      )}

      {/* Create modal */}
      <Modal open={showCreate} onClose={() => { setShowCreate(false); setSelectedPluginName(''); }} title="Create Job">
        <JobForm
          plugins={pluginOptions}
          parameterSchema={
            selectedPluginName
              ? (plugins ?? []).find((p) => p.name === selectedPluginName)?.parameterSchema as unknown as { type: string; properties?: Record<string, { type: string; title?: string; description?: string; default?: unknown; enum?: unknown[]; minimum?: number; maximum?: number }>; required?: string[] }
              : undefined
          }
          onPluginChange={(name) => setSelectedPluginName(name)}
          onSubmit={(data) => createMutation.mutate({
            name: data.name,
            pluginName: data.pluginName,
            schedule: data.schedule,
            parameters: data.parameters,
            enabled: true,
            saveResults: data.saveResults,
            dataDestination: data.dataDestination,
            errorPolicy: { retryCount: 0, retryDelayMs: 0, onFailure: 'stop_workflow' },
          })}
          onCancel={() => { setShowCreate(false); setSelectedPluginName(''); }}
          isLoading={createMutation.isPending}
        />
        {createMutation.isError && (
          <p style={{ color: 'var(--error)', fontSize: '0.8125rem', marginTop: '8px' }}>
            {friendlyError(createMutation.error)}
          </p>
        )}
      </Modal>

      {isLoading && (
        <div className="empty-state">
          <div className="empty-state-title">Loading jobs…</div>
        </div>
      )}

      {error && (
        <div style={{ padding: '32px', textAlign: 'center' }}>
          <p style={{ color: 'var(--error)', marginBottom: '4px', fontWeight: 600 }}>Failed to load jobs.</p>
          <p style={{ color: 'var(--fg-muted)', fontSize: '0.8125rem', marginBottom: '12px' }}>{friendlyError(error)}</p>
          <button className="btn btn-secondary btn-sm" onClick={() => void refetch()}>
            Retry
          </button>
        </div>
      )}

      {jobs && (
        <>
          {/* Search / filter bar */}
          <div style={{ marginBottom: '12px', display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="text"
              placeholder="Search by name or plugin…"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              className="input"
              aria-label="Search jobs by name or plugin"
              style={{ width: '260px' }}
            />
            {allGroups.length > 0 && (
              <select
                value={groupFilter}
                onChange={(e) => setGroupFilter(e.target.value)}
                className="select"
                style={{ width: 'auto' }}
              >
                <option value="">All groups</option>
                {allGroups.map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>
            )}
            {tagFilter && (
              <span className="badge badge-info" style={{ gap: '6px', padding: '4px 10px' }}>
                Tag: {tagFilter}
                <button
                  onClick={() => setTagFilter('')}
                  style={{
                    background: 'none', border: 'none', cursor: 'pointer',
                    fontSize: '1rem', lineHeight: 1, padding: '0 0 0 2px', color: 'inherit'
                  }}
                >
                  ×
                </button>
              </span>
            )}
            {(searchText || groupFilter || tagFilter) && (
              <button
                onClick={() => { setSearchText(''); setGroupFilter(''); setTagFilter(''); }}
                className="btn btn-ghost btn-sm"
              >
                Clear filters
              </button>
            )}
          </div>

          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            {filteredJobs.length === 0 ? (
              <div className="empty-state">
                  {jobs.length === 0 ? (
                  <>
                    <div className="empty-state-title">No jobs yet</div>
                    <div className="empty-state-desc" style={{ marginBottom: '16px' }}>
                      Create your first job to get started.
                    </div>
                    <button className="btn btn-primary" onClick={() => setShowCreate(true)}>
                      + Create Job
                    </button>
                  </>
                ) : (
                  <>
                    <div className="empty-state-title">No jobs match your filters</div>
                    <div className="empty-state-desc">
                      Try adjusting your search or filters.
                    </div>
                  </>
                )}
              </div>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Plugin</th>
                    <th>Schedule</th>
                    <th>Last Run</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredJobs.map((job) => {
                    const isStarting = runMutation.isPending && runMutation.variables === job.id;
                    const isPolling = !!activeExecutionByJob[job.id];
                    const isToggling =
                      toggleMutation.isPending &&
                      (toggleMutation.variables as { jobId: string } | undefined)?.jobId === job.id;
                    const isDeleting = deleteMutation.isPending && deleteMutation.variables === job.id;
                    const isCancelling = cancelMutation.isPending && cancelMutation.variables === job.id;
                    const execId = activeExecutionByJob[job.id];
                    const isPendingDelete = confirmDeleteId === job.id;

                    return (
                      <tr key={job.id}>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <label className="toggle" title={job.enabled ? 'Disable' : 'Enable'} onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={job.enabled}
                                disabled={isToggling}
                                aria-label={`${job.enabled ? 'Disable' : 'Enable'} job "${job.name}"`}
                                onChange={() => {
                                  if (job.enabled && !confirm(`Disable "${job.name}"? Scheduled executions will stop.`)) return;
                                  toggleMutation.mutate({ jobId: job.id, enabled: !job.enabled });
                                }}
                              />
                              <span className="toggle-track" />
                            </label>
                            <Link
                              to={`/jobs/${job.id}`}
                              style={{ fontWeight: 600, color: job.enabled ? 'var(--fg)' : 'var(--text-muted)' }}
                            >
                              {job.name}
                            </Link>
                            {job.group && (
                              <span
                                onClick={() => setGroupFilter(job.group!)}
                                style={{
                                  fontSize: '0.6875rem',
                                  color: 'var(--fg-subtle)',
                                  background: 'var(--bg-subtle, #f3f4f6)',
                                  border: '1px solid var(--border, #e5e7eb)',
                                  borderRadius: '4px',
                                  padding: '1px 7px',
                                  cursor: 'pointer',
                                  userSelect: 'none',
                                }}
                              >
                                {job.group}
                              </span>
                            )}
                            {(job.tags ?? []).map((tag) => {
                              const { bg, color } = tagColor(tag);
                              return (
                                <span
                                  key={tag}
                                  onClick={() => setTagFilter(tag)}
                                  className="tag"
                                  style={{ background: bg, color, cursor: 'pointer', userSelect: 'none' }}
                                >
                                  {tag}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                        <td style={{ color: 'var(--fg-muted)' }}>{job.pluginName}</td>
                        <td>
                          <span className="mono" style={{ color: 'var(--fg-muted)' }}>
                            {job.schedule
                              ? job.schedule.type === 'cron'
                                ? job.schedule.cronExpression ?? '—'
                                : job.schedule.type
                              : <span style={{ color: 'var(--fg-subtle)' }}>—</span>}
                          </span>
                        </td>
                        <td style={{ color: 'var(--fg-muted)', fontSize: '0.8125rem' }}>
                          {isPolling && execId ? (
                            <span className="animate-pulse" style={{ color: 'var(--info)', fontSize: '0.75rem' }}>
                              Running…{' '}
                              <Link to={`/executions/${execId}`} className="mono">
                                {execId.slice(0, 8)}…
                              </Link>
                            </span>
                          ) : completedExecutionByJob[job.id] ? (
                            <Link to={`/results/${completedExecutionByJob[job.id]}`} title="View results">
                              View results →
                            </Link>
                          ) : job.lastRunAt ? (
                            <span title={job.lastRunAt}>
                              {formatTimestamp(job.lastRunAt)}
                              {job.lastRunStatus === 'failed' && (
                                <span style={{ color: 'var(--error)', marginLeft: '6px' }}>failed</span>
                              )}
                            </span>
                          ) : '—'}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          {isPendingDelete ? (
                            <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end', alignItems: 'center' }}>
                              <span style={{ fontSize: '0.75rem', color: 'var(--fg-muted)' }}>Delete this job?</span>
                              <button
                                onClick={() => deleteMutation.mutate(job.id)}
                                disabled={isDeleting}
                                className="btn btn-destructive btn-xs"
                              >
                                {isDeleting ? 'Deleting…' : 'Yes'}
                              </button>
                              <button
                                onClick={() => setConfirmDeleteId(null)}
                                disabled={isDeleting}
                                className="btn btn-secondary btn-xs"
                              >
                                No
                              </button>
                            </div>
                          ) : (
                            <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end', alignItems: 'center' }}>
                              {isPolling ? (
                                <button
                                  onClick={() => cancelMutation.mutate(job.id)}
                                  disabled={isCancelling}
                                  className="btn btn-outline btn-xs"
                                  style={{ borderColor: 'var(--warning)', color: 'var(--warning)' }}
                                >
                                  {isCancelling ? 'Cancelling…' : 'Cancel'}
                                </button>
                              ) : (
                                <button
                                  onClick={() => runMutation.mutate(job.id)}
                                  disabled={isStarting || !job.enabled}
                                  className="btn btn-outline btn-xs"
                                  style={{ borderColor: 'var(--info)', color: 'var(--info)' }}
                                >
                                  {isStarting ? 'Starting…' : 'Run'}
                                </button>
                              )}
                              <button
                                onClick={() => cloneMutation.mutate(job.id)}
                                disabled={cloneMutation.isPending && cloneMutation.variables === job.id}
                                className="btn btn-outline btn-xs"
                              >
                                Clone
                              </button>
                              <button
                                onClick={() => setConfirmDeleteId(job.id)}
                                className="btn btn-outline btn-xs"
                                style={{ borderColor: '#fca5a5', color: 'var(--error)' }}
                              >
                                Delete
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}
