import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';

interface EnvVariable {
  key: string;
  value: string;
  isSecret: boolean;
}

export default function EnvVariablesPage() {
  const qc = useQueryClient();
  const [showAdd, setShowAdd] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const [newIsSecret, setNewIsSecret] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(new Set());
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

  const { data: variables, isLoading, error, refetch } = useQuery<EnvVariable[]>({
    queryKey: ['env-variables'],
    queryFn: () => api.get<EnvVariable[]>('/env'),
  });

  const createMutation = useMutation({
    mutationFn: (v: EnvVariable) => api.post<EnvVariable>('/env', v),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['env-variables'] });
      setShowAdd(false);
      setNewKey('');
      setNewValue('');
      setNewIsSecret(false);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ key, value }: { key: string; value: string }) =>
      api.put<EnvVariable>(`/env/${encodeURIComponent(key)}`, { value }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['env-variables'] });
      setEditingKey(null);
      setEditValue('');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (key: string) => api.delete<void>(`/env/${encodeURIComponent(key)}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['env-variables'] });
      setConfirmDeleteKey(null);
    },
  });

  const toggleReveal = (key: string) => {
    setRevealedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div >
      <div className="page-header">
        <div>
          <h1 className="page-title">Environment Variables</h1>
          <p className="page-subtitle">
            {isLoading ? 'Loading...' : variables ? `${variables.length} variable${variables.length !== 1 ? 's' : ''}` : ''}
          </p>
        </div>
        <button onClick={() => setShowAdd((v) => !v)} className="btn btn-primary">
          + Add Variable
        </button>
      </div>

      <div className="card" style={{ marginBottom: '20px', padding: '16px 20px', background: 'var(--bg-subtle)', border: '1px solid var(--border)' }}>
        <p style={{ margin: '0 0 8px', fontSize: '0.8125rem', color: 'var(--fg-muted)', lineHeight: 1.6 }}>
          환경변수는 플러그인 실행 시 <code style={{ background: 'var(--bg)', padding: '1px 5px', borderRadius: '3px', fontSize: '0.75rem' }}>parameters.env</code>로 전달됩니다.
          DB 접속 정보, API 키 등 여러 Job에서 공통으로 사용하는 설정값을 한곳에서 관리할 수 있습니다.
        </p>
        <div style={{ display: 'flex', gap: '16px', fontSize: '0.775rem', color: 'var(--fg-subtle)', flexWrap: 'wrap' }}>
          <span><strong style={{ color: 'var(--fg-muted)' }}>Plain</strong> — 값이 그대로 표시됩니다</span>
          <span><strong style={{ color: 'var(--fg-muted)' }}>Secret</strong> — UI에서 마스킹 처리됩니다 (비밀번호, API 키 등)</span>
        </div>
        <p style={{ margin: '8px 0 0', fontSize: '0.775rem', color: 'var(--fg-subtle)' }}>
          예시: 여기에 <code style={{ background: 'var(--bg)', padding: '1px 5px', borderRadius: '3px', fontSize: '0.75rem' }}>DB_CONNECTION_STRING</code>을 등록하면,
          플러그인 파라미터에 직접 접속 정보를 입력하지 않아도 됩니다.
        </p>
      </div>

      {showAdd && (
        <div className="card" style={{ marginBottom: '20px' }}>
          <h3 style={{ margin: '0 0 16px' }}>New Variable</h3>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: '12px', alignItems: 'end' }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">Key *</label>
              <input
                className="input"
                value={newKey}
                onChange={(e) => setNewKey(e.target.value)}
                placeholder="MY_API_KEY"
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="field-label">Value *</label>
              <input
                className="input"
                type={newIsSecret ? 'password' : 'text'}
                value={newValue}
                onChange={(e) => setNewValue(e.target.value)}
                placeholder="value"
              />
            </div>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', color: 'var(--fg-muted)', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                <input
                  type="checkbox"
                  checked={newIsSecret}
                  onChange={(e) => setNewIsSecret(e.target.checked)}
                />
                Secret
              </label>
              <button
                onClick={() => {
                  if (!newKey.trim() || !newValue) return;
                  createMutation.mutate({ key: newKey.trim(), value: newValue, isSecret: newIsSecret });
                }}
                disabled={createMutation.isPending || !newKey.trim()}
                className="btn btn-primary btn-sm"
              >
                {createMutation.isPending ? 'Saving...' : 'Save'}
              </button>
              <button
                onClick={() => { setShowAdd(false); setNewKey(''); setNewValue(''); setNewIsSecret(false); }}
                className="btn btn-secondary btn-sm"
              >
                Cancel
              </button>
            </div>
          </div>
          {createMutation.isError && (
            <p className="field-hint" style={{ color: 'var(--error)', marginTop: '8px' }}>
              Failed to create variable.
            </p>
          )}
        </div>
      )}

      {isLoading && (
        <div className="empty-state">
          <div className="spinner" style={{ margin: '0 auto 12px' }} />
          <p className="empty-state-desc">Loading...</p>
        </div>
      )}

      {error && (
        <div className="alert alert-error">
          Failed to load environment variables.{' '}
          <button onClick={() => void refetch()} className="btn btn-outline btn-sm" style={{ marginLeft: '8px' }}>
            Retry
          </button>
        </div>
      )}

      {variables && (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          {variables.length === 0 ? (
            <div className="empty-state">
              <div className="empty-state-title">No variables yet</div>
              <div className="empty-state-desc">
                DB 접속 정보, API 키 등 플러그인에서 사용할 공통 설정값을 등록하세요.
              </div>
              <button onClick={() => setShowAdd(true)} className="btn btn-primary" style={{ marginTop: '12px' }}>
                + Add Variable
              </button>
            </div>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Key</th>
                  <th>Value</th>
                  <th>Type</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {variables.map((v) => {
                  const isRevealed = revealedKeys.has(v.key);
                  const isEditing = editingKey === v.key;
                  const isDeleting = deleteMutation.isPending && deleteMutation.variables === v.key;
                  const isPendingDelete = confirmDeleteKey === v.key;

                  return (
                    <tr key={v.key}>
                      <td>
                        <span className="mono" style={{ fontWeight: 600 }}>{v.key}</span>
                      </td>
                      <td>
                        {isEditing ? (
                          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                            <input
                              className="input"
                              type={v.isSecret ? 'password' : 'text'}
                              value={editValue}
                              onChange={(e) => setEditValue(e.target.value)}
                              autoFocus
                              style={{ width: '240px' }}
                            />
                            <button
                              onClick={() => updateMutation.mutate({ key: v.key, value: editValue })}
                              disabled={updateMutation.isPending}
                              className="btn btn-primary btn-sm"
                            >
                              {updateMutation.isPending ? 'Saving...' : 'Save'}
                            </button>
                            <button
                              onClick={() => { setEditingKey(null); setEditValue(''); }}
                              className="btn btn-secondary btn-sm"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <span className="mono" style={{ color: 'var(--fg-muted)' }}>
                            {v.isSecret && !isRevealed ? '••••••••' : v.value}
                          </span>
                        )}
                      </td>
                      <td>
                        {v.isSecret ? (
                          <span className="badge badge-warning">Secret</span>
                        ) : (
                          <span className="badge badge-default">Plain</span>
                        )}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {isPendingDelete ? (
                          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', alignItems: 'center' }}>
                            <span style={{ fontSize: '0.8rem', color: 'var(--fg-muted)' }}>Delete this variable?</span>
                            <button
                              onClick={() => deleteMutation.mutate(v.key)}
                              disabled={isDeleting}
                              className="btn btn-destructive btn-xs"
                            >
                              {isDeleting ? 'Deleting...' : 'Yes'}
                            </button>
                            <button
                              onClick={() => setConfirmDeleteKey(null)}
                              className="btn btn-outline btn-xs"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                            {v.isSecret && (
                              <button
                                onClick={() => toggleReveal(v.key)}
                                className="btn btn-ghost btn-sm"
                              >
                                {isRevealed ? 'Hide' : 'Show'}
                              </button>
                            )}
                            <button
                              onClick={() => { setEditingKey(v.key); setEditValue(v.value); }}
                              className="btn btn-outline btn-sm"
                            >
                              Edit
                            </button>
                            <button
                              onClick={() => setConfirmDeleteKey(v.key)}
                              className="btn btn-destructive btn-xs"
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
      )}
    </div>
  );
}
