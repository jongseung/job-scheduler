import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams, Link } from 'react-router-dom';
import { api } from '../api/client';

const PAGE_SIZE = 25;

interface ResultsResponse {
  rows: Record<string, unknown>[];
  total: number;
}

type SortDir = 'asc' | 'desc';

export default function ResultsPage() {
  const { executionId } = useParams<{ executionId: string }>();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  const offset = (page - 1) * PAGE_SIZE;

  const { data, isLoading, error } = useQuery<ResultsResponse>({
    queryKey: ['results', executionId, page],
    queryFn: () =>
      api.get<ResultsResponse>(`/results/${executionId}?limit=${PAGE_SIZE}&offset=${offset}`),
    enabled: !!executionId,
  });

  const columns = useMemo(() => {
    if (!data || data.rows.length === 0) return [];
    return Object.keys(data.rows[0]);
  }, [data]);

  const filteredRows = useMemo(() => {
    if (!data) return [];
    let rows = data.rows;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      rows = rows.filter((row) =>
        Object.values(row).some((v) => String(v ?? '').toLowerCase().includes(q)),
      );
    }
    if (sortCol) {
      rows = [...rows].sort((a, b) => {
        const av = String(a[sortCol] ?? '');
        const bv = String(b[sortCol] ?? '');
        const cmp = av.localeCompare(bv, undefined, { numeric: true });
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }
    return rows;
  }, [data, search, sortCol, sortDir]);

  const totalPages = search.trim()
    ? Math.ceil(filteredRows.length / PAGE_SIZE)
    : data ? Math.ceil(data.total / PAGE_SIZE) : 1;

  const pagedRows = search.trim()
    ? filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
    : filteredRows;

  const handleSort = (col: string) => {
    if (sortCol === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortCol(col);
      setSortDir('asc');
    }
  };

  const exportUrl = executionId ? `/api/results/${executionId}/export` : '#';

  if (isLoading) {
    return (
      <div >
        <div className="empty-state">
          <div className="spinner" style={{ margin: '0 auto 12px' }} />
          <p className="empty-state-desc">Loading results...</p>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div >
        <Link to="/executions" className="back-link">← Back to Executions</Link>
        <div className="alert alert-error" style={{ marginTop: '24px' }}>
          No results found for this execution.
        </div>
      </div>
    );
  }

  return (
    <div >
      <div style={{ marginBottom: '24px' }}>
        <Link to="/executions" className="back-link">← Back to Executions</Link>
        <div className="page-header" style={{ marginTop: '12px' }}>
          <div>
            <h1 className="page-title">Results</h1>
            <div className="mono page-subtitle">{executionId}</div>
            <div className="page-subtitle">{data.total} row{data.total !== 1 ? 's' : ''}</div>
          </div>
          <a href={exportUrl} className="btn btn-secondary">
            Export CSV
          </a>
        </div>
      </div>

      <div style={{ marginBottom: '16px' }}>
        <input
          className="input"
          type="text"
          placeholder="Search rows..."
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          style={{ width: '280px' }}
        />
      </div>

      <div className="card" style={{ padding: 0, overflow: 'auto' }}>
        {filteredRows.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-title">No rows match your search</div>
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                {columns.map((col) => (
                  <th
                    key={col}
                    onClick={() => handleSort(col)}
                    style={{ cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }}
                  >
                    {col}{sortCol === col ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pagedRows.map((row, idx) => (
                <tr key={idx}>
                  {columns.map((col) => (
                    <td
                      key={col}
                      style={{ maxWidth: '300px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                      title={String(row[col] ?? '')}
                    >
                      {row[col] === null || row[col] === undefined
                        ? <span style={{ color: 'var(--fg-subtle)' }}>—</span>
                        : typeof row[col] === 'object'
                        ? <code className="mono">{JSON.stringify(row[col])}</code>
                        : String(row[col])}
                    </td>
                  ))}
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
    </div>
  );
}
