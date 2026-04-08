import type { JobStatus } from '../api/client';

type Status = JobStatus | 'enabled' | 'disabled';

const CLASS_MAP: Partial<Record<Status, string>> = {
  pending:   'badge badge-info',
  queued:    'badge badge-warning',
  running:   'badge badge-info',
  completed: 'badge badge-success',
  failed:    'badge badge-destructive',
  enabled:   'badge badge-success',
  disabled:  'badge badge-default',
};

interface Props {
  status: Status;
}

export default function StatusBadge({ status }: Props) {
  const cls = CLASS_MAP[status] ?? 'badge badge-default';
  return (
    <span className={cls} style={{ textTransform: 'capitalize' }}>
      <span className="badge-dot" />
      {status}
    </span>
  );
}
