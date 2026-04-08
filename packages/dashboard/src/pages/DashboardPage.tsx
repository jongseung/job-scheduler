import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Activity, Users, ListTodo, Clock } from 'lucide-react';
import { api } from '../api/client';
import type { Execution, SystemHealth, Job } from '../api/client';
import StatusBadge from '../components/StatusBadge';
import { useJobEvents } from '../hooks/useJobEvents';

function relativeTime(dateStr: string): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const diffMs = now - then;
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(dateStr).toLocaleDateString();
}

interface StatCardProps {
  label: string;
  value: string | number;
  subtitle?: string;
  icon: React.ReactNode;
  iconBg: string;
  iconColor: string;
}

function StatCard({ label, value, subtitle, icon, iconBg, iconColor }: StatCardProps) {
  return (
    <div className="stat-card" style={{ display: 'flex', alignItems: 'flex-start', gap: '16px', borderLeft: 'none' }}>
      <div style={{
        width: 44, height: 44, borderRadius: 'var(--radius)', background: iconBg,
        display: 'flex', alignItems: 'center', justifyContent: 'center', color: iconColor, flexShrink: 0
      }}>
        {icon}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="stat-label" style={{ marginBottom: 4 }}>{label}</div>
        <div className="stat-value" style={{ fontSize: 24, lineHeight: 1 }}>{value}</div>
        {subtitle && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>{subtitle}</div>}
      </div>
    </div>
  );
}

export default function DashboardPage() {
  useJobEvents();

  const { data: health } = useQuery<SystemHealth>({
    queryKey: ['dashboard', 'health'],
    queryFn: () => api.get<SystemHealth>('/health'),
  });

  const { data: jobs } = useQuery<Job[]>({
    queryKey: ['jobs'],
    queryFn: () => api.get<Job[]>('/jobs'),
  });
  const jobNameMap = new Map((jobs ?? []).map((j) => [j.id, j.name]));

  const { data: executionsResponse } = useQuery<{ data: Execution[]; total: number }>({
    queryKey: ['dashboard', 'recent-executions'],
    queryFn: () => api.get<{ data: Execution[]; total: number }>('/executions?limit=10'),
  });
  const recentExecutions = executionsResponse?.data;

  // status used for subtitle text only

  return (
    <div>
      <div className="page-header" style={{ display: 'block', marginBottom: '28px' }}>
        <h1 className="page-title">Dashboard</h1>
        <p className="page-subtitle">System overview and recent activity</p>
      </div>

      {/* Stats row */}
      <div style={{ display: 'flex', gap: '12px', marginBottom: '20px', flexWrap: 'wrap' }}>
        <StatCard
          label="System Status"
          value={health?.status ?? '—'}
          subtitle={health?.status === 'ok' ? 'All systems operational' : undefined}
          icon={<Activity size={20} />}
          iconBg="var(--success-light)"
          iconColor="var(--success)"
        />
        <StatCard
          label="Busy Workers"
          value={health?.workerPool?.busy ?? '—'}
          subtitle={health ? `${health.workerPool?.idle ?? 0} idle of ${health.workerPool?.size ?? 0}` : undefined}
          icon={<Users size={20} />}
          iconBg="var(--info-light)"
          iconColor="var(--info)"
        />
        <StatCard
          label="Queue Depth"
          value={health?.workerPool?.queueDepth ?? '—'}
          subtitle="Pending jobs"
          icon={<ListTodo size={20} />}
          iconBg="var(--warning-light)"
          iconColor="var(--warning)"
        />
        <StatCard
          label="Uptime"
          value={health ? `${Math.floor((health.uptime ?? 0) / 3600)}h` : '—'}
          subtitle={health ? `${Math.round(health.memory?.rss / 1048576)}MB memory` : undefined}
          icon={<Clock size={20} />}
          iconBg="var(--primary-light)"
          iconColor="var(--primary)"
        />
      </div>

      {/* Worker pool + Memory */}
      {health && (
        <div className="card" style={{ marginBottom: '16px' }}>
          <div style={{ display: 'flex', gap: '40px', flexWrap: 'wrap' }}>
            <div>
              <div style={{
                fontSize: '0.6875rem', fontWeight: 600, color: 'var(--fg-subtle)',
                textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '10px'
              }}>
                Worker Pool
              </div>
              <div style={{ display: 'flex', gap: '20px', fontSize: '0.8125rem' }}>
                {[
                  ['Size',  health.workerPool?.size],
                  ['Busy',  health.workerPool?.busy],
                  ['Idle',  health.workerPool?.idle],
                  ['Queue', health.workerPool?.queueDepth],
                ].map(([label, val]) => (
                  <div key={String(label)}>
                    <span style={{ color: 'var(--fg-subtle)', marginRight: 5 }}>{label}</span>
                    <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{val ?? '—'}</strong>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div style={{
                fontSize: '0.6875rem', fontWeight: 600, color: 'var(--fg-subtle)',
                textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '10px'
              }}>
                Memory
              </div>
              <div style={{ display: 'flex', gap: '20px', fontSize: '0.8125rem' }}>
                {[
                  ['RSS',  health.memory ? `${Math.round(health.memory.rss / 1048576)}MB` : '—'],
                  ['Heap', health.memory ? `${Math.round(health.memory.heapUsed / 1048576)}MB` : '—'],
                  ['DB',   health.database ? `${Math.round(health.database.sizeBytes / 1024)}KB` : '—'],
                ].map(([label, val]) => (
                  <div key={String(label)}>
                    <span style={{ color: 'var(--fg-subtle)', marginRight: 5 }}>{label}</span>
                    <strong className="mono">{val}</strong>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Recent Executions */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          padding: '16px 20px', borderBottom: '1px solid var(--border-subtle)'
        }}>
          <h2 style={{ fontSize: '0.9375rem', fontWeight: 700, margin: 0 }}>Recent Executions</h2>
          <Link
            to="/executions"
            style={{ fontSize: '0.75rem', color: 'var(--fg-subtle)', display: 'flex', alignItems: 'center', gap: 4 }}
          >
            View all →
          </Link>
        </div>

        {!recentExecutions || recentExecutions.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon">◈</div>
            <div className="empty-state-title">No executions yet</div>
            <div className="empty-state-desc">Run a job to see execution history here.</div>
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Job</th>
                <th>Status</th>
                <th>Started</th>
                <th>Duration</th>
              </tr>
            </thead>
            <tbody>
              {recentExecutions.map((exec) => (
                <tr key={exec.id}>
                  <td>
                    <Link
                      to={`/jobs/${exec.jobId}`}
                      style={{ fontWeight: 600, color: 'var(--fg)' }}
                    >
                      {jobNameMap.get(exec.jobId) ?? exec.jobId}
                    </Link>
                  </td>
                  <td>
                    <StatusBadge status={exec.status} />
                  </td>
                  <td style={{ color: 'var(--fg-muted)', fontVariantNumeric: 'tabular-nums' }}>
                    {exec.startTime ? relativeTime(exec.startTime) : '—'}
                  </td>
                  <td style={{ color: 'var(--fg-muted)', fontVariantNumeric: 'tabular-nums' }}>
                    {exec.durationMs
                      ? `${(exec.durationMs / 1000).toFixed(1)}s`
                      : exec.status === 'running'
                      ? <span className="animate-pulse" style={{ color: 'var(--info)' }}>Running…</span>
                      : '—'}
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
