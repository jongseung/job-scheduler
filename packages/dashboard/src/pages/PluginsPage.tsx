import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import type { PluginMetadata } from '../api/client';
import Modal from '../components/Modal';

const BUILT_IN_PLUGINS = new Set(['log', 'echo', 'sleep', 'http_request']);

function RuntimeBadge({ runtime }: { runtime: 'node' | 'python' }) {
  const isNode = runtime === 'node';
  return (
    <span className={isNode ? 'badge badge-info' : 'badge badge-success'}>
      {isNode ? 'Node.js' : 'Python'}
    </span>
  );
}

function VersionBadge({ version }: { version: string }) {
  return (
    <span className="badge badge-default">v{version}</span>
  );
}

function paramSummary(schema: Record<string, unknown>): string {
  const props = schema.properties as Record<string, unknown> | undefined;
  if (!props) return 'No parameters';
  const total = Object.keys(props).length;
  const required = Array.isArray(schema.required) ? (schema.required as string[]).length : 0;
  if (total === 0) return 'No parameters';
  return `${total} parameter${total !== 1 ? 's' : ''}${required > 0 ? `, ${required} required` : ''}`;
}

interface RegisterForm {
  name: string;
  version: string;
  description: string;
  parameterSchema: string;
  mainPy: string;
  requirements: string;
}

const DEFAULT_FORM: RegisterForm = {
  name: '',
  version: '1.0.0',
  description: '',
  parameterSchema: '{\n  "type": "object",\n  "properties": {},\n  "required": []\n}',
  mainPy: 'from job_scheduler.plugin import BasePlugin, PluginResult\n\nclass Plugin(BasePlugin):\n    async def execute(self, params: dict) -> PluginResult:\n        return PluginResult(success=True, data={})\n',
  requirements: '',
};

export default function PluginsPage() {
  const queryClient = useQueryClient();
  const [showModal, setShowModal] = useState(false);
  const [editingPlugin, setEditingPlugin] = useState<string | null>(null);
  const [form, setForm] = useState<RegisterForm>(DEFAULT_FORM);
  const [formError, setFormError] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);

  const { data: plugins, isLoading, error, refetch } = useQuery<PluginMetadata[]>({
    queryKey: ['plugins'],
    queryFn: () => api.get<PluginMetadata[]>('/plugins'),
  });

  const registerMutation = useMutation({
    mutationFn: (body: { pluginJson: string; mainPy: string; requirements: string }) =>
      api.post('/plugins/upload', body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['plugins'] });
      setShowModal(false);
      setForm(DEFAULT_FORM);
      setFormError('');
    },
    onError: (err: Error) => {
      setFormError(err.message || 'Failed to register plugin');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (name: string) => api.delete(`/plugins/${name}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['plugins'] });
      setDeleteConfirm(null);
    },
  });

  const reloadMutation = useMutation({
    mutationFn: () => api.post('/plugins/reload'),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['plugins'] });
    },
  });

  const editMutation = useMutation({
    mutationFn: async (body: { name: string; pluginJson: string; mainPy: string; requirements: string }) => {
      await api.delete(`/plugins/${body.name}`);
      return api.post('/plugins/upload', { pluginJson: body.pluginJson, mainPy: body.mainPy, requirements: body.requirements });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['plugins'] });
      setShowModal(false);
      setEditingPlugin(null);
      setForm(DEFAULT_FORM);
      setFormError('');
    },
    onError: (err: Error) => {
      setFormError(err.message || 'Failed to update plugin');
    },
  });

  async function openEditModal(plugin: PluginMetadata) {
    setEditingPlugin(plugin.name);
    setForm({
      name: plugin.name,
      version: plugin.version,
      description: plugin.description ?? '',
      parameterSchema: JSON.stringify(plugin.parameterSchema, null, 2),
      mainPy: '# Loading source code...',
      requirements: '',
    });
    setFormError('');
    setShowModal(true);

    // Fetch actual source code from server
    try {
      const source = await api.get<{ pluginJson: string; mainPy: string; requirements: string }>(
        `/plugins/${plugin.name}/source`,
      );
      setForm((prev) => ({
        ...prev,
        mainPy: source.mainPy || DEFAULT_FORM.mainPy,
        requirements: source.requirements || '',
        parameterSchema: (() => {
          try {
            const parsed = JSON.parse(source.pluginJson);
            return JSON.stringify(parsed.parameterSchema ?? {}, null, 2);
          } catch { return prev.parameterSchema; }
        })(),
      }));
    } catch {
      // Source not available (built-in plugin), use template
      setForm((prev) => ({ ...prev, mainPy: DEFAULT_FORM.mainPy }));
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');

    if (!form.name.trim()) {
      setFormError('Plugin name is required');
      return;
    }

    let parsedSchema: Record<string, unknown>;
    try {
      parsedSchema = JSON.parse(form.parameterSchema) as Record<string, unknown>;
    } catch {
      setFormError('Parameter Schema must be valid JSON');
      return;
    }

    const pluginJson = JSON.stringify({
      name: form.name.trim(),
      version: form.version.trim() || '1.0.0',
      description: form.description.trim(),
      runtime: 'python',
      entrypoint: 'main.py',
      parameterSchema: parsedSchema,
    });

    if (editingPlugin) {
      editMutation.mutate({
        name: form.name.trim(),
        pluginJson,
        mainPy: form.mainPy,
        requirements: form.requirements,
      });
    } else {
      registerMutation.mutate({
        pluginJson,
        mainPy: form.mainPy,
        requirements: form.requirements,
      });
    }
  }

  return (
    <div >
      <div className="page-header">
        <div>
          <h1 className="page-title">Plugins</h1>
          <p className="page-subtitle">
            {isLoading ? 'Loading...' : plugins ? `${plugins.length} plugin${plugins.length !== 1 ? 's' : ''} registered` : ''}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '10px' }}>
          <button
            onClick={() => reloadMutation.mutate()}
            disabled={reloadMutation.isPending}
            className="btn btn-secondary"
          >
            {reloadMutation.isPending ? 'Reloading...' : '↺ Reload Plugins'}
          </button>
          <button
            onClick={() => { setShowModal(true); setForm(DEFAULT_FORM); setFormError(''); }}
            className="btn btn-primary"
          >
            + Register Plugin
          </button>
        </div>
      </div>

      {isLoading && (
        <div className="empty-state">
          <div className="spinner" style={{ margin: '0 auto 12px' }} />
          <p className="empty-state-desc">Loading plugins...</p>
        </div>
      )}

      {error && (
        <div className="alert alert-error">
          Failed to load plugins.{' '}
          <button onClick={() => void refetch()} className="btn btn-outline btn-sm" style={{ marginLeft: '8px' }}>
            Retry
          </button>
        </div>
      )}

      {plugins && plugins.length === 0 && (
        <div className="card">
          <div className="empty-state">
            <div className="empty-state-title">No plugins registered</div>
            <div className="empty-state-desc">Click "Register Plugin" to add your first plugin.</div>
          </div>
        </div>
      )}

      {plugins && plugins.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: '16px' }}>
          {plugins.map((plugin) => {
            const isBuiltIn = BUILT_IN_PLUGINS.has(plugin.name);
            return (
              <div key={plugin.name} className="card" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 700, fontSize: '0.9375rem' }}>{plugin.name}</span>
                  <VersionBadge version={plugin.version} />
                  <RuntimeBadge runtime={plugin.runtime} />
                  {isBuiltIn && (
                    <span className="badge badge-warning">built-in</span>
                  )}
                </div>

                <p style={{ fontSize: '0.8125rem', color: 'var(--fg-muted)', margin: 0, lineHeight: 1.5 }}>
                  {plugin.description || <em>No description</em>}
                </p>

                <div style={{ fontSize: '0.8rem', color: 'var(--fg-subtle)' }}>
                  {paramSummary(plugin.parameterSchema)}
                </div>

                {!isBuiltIn && (
                  <div style={{ marginTop: '4px' }}>
                    {deleteConfirm === plugin.name ? (
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <span style={{ fontSize: '0.8rem', color: 'var(--fg)' }}>Delete "{plugin.name}"?</span>
                        <button
                          onClick={() => deleteMutation.mutate(plugin.name)}
                          disabled={deleteMutation.isPending}
                          className="btn btn-destructive btn-xs"
                        >
                          {deleteMutation.isPending ? 'Deleting...' : 'Confirm'}
                        </button>
                        <button
                          onClick={() => setDeleteConfirm(null)}
                          className="btn btn-outline btn-xs"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: '8px' }}>
                        {plugin.runtime === 'python' && (
                          <button
                            onClick={() => openEditModal(plugin)}
                            className="btn btn-outline btn-sm"
                          >
                            Edit
                          </button>
                        )}
                        <button
                          onClick={() => setDeleteConfirm(plugin.name)}
                          className="btn btn-destructive btn-sm"
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <Modal
        open={showModal}
        onClose={() => { setShowModal(false); setEditingPlugin(null); }}
        title={editingPlugin ? 'Edit Plugin' : 'Register Plugin'}
        width="640px"
      >
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 160px', gap: '14px' }}>
            <div className="field">
              <label className="field-label">Plugin Name *</label>
              <input
                className="input"
                type="text"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="my_plugin"
                required
                disabled={!!editingPlugin}
              />
            </div>
            <div className="field">
              <label className="field-label">Version</label>
              <input
                className="input"
                type="text"
                value={form.version}
                onChange={(e) => setForm((f) => ({ ...f, version: e.target.value }))}
                placeholder="1.0.0"
              />
            </div>
          </div>

          <div className="field">
            <label className="field-label">Description</label>
            <textarea
              className="textarea"
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Briefly describe what this plugin does"
              rows={2}
            />
          </div>

          <div className="field">
            <label className="field-label">Parameter Schema (JSON Schema)</label>
            <textarea
              value={form.parameterSchema}
              onChange={(e) => setForm((f) => ({ ...f, parameterSchema: e.target.value }))}
              rows={6}
              spellCheck={false}
              className="mono"
              style={{
                width: '100%',
                padding: '12px',
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius-sm)',
                background: '#1e293b',
                color: '#e2e8f0',
                resize: 'vertical',
                minHeight: '120px',
                outline: 'none',
                lineHeight: 1.6,
              }}
            />
          </div>

          <div className="field">
            <label className="field-label">Main Script (main.py) *</label>
            <textarea
              value={form.mainPy}
              onChange={(e) => setForm((f) => ({ ...f, mainPy: e.target.value }))}
              rows={10}
              spellCheck={false}
              className="mono"
              style={{
                width: '100%',
                padding: '12px',
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius-sm)',
                background: '#1e293b',
                color: '#e2e8f0',
                resize: 'vertical',
                minHeight: '200px',
                outline: 'none',
                lineHeight: 1.6,
              }}
            />
          </div>

          <div className="field">
            <label className="field-label">Requirements (optional, one per line)</label>
            <textarea
              className="textarea mono"
              value={form.requirements}
              onChange={(e) => setForm((f) => ({ ...f, requirements: e.target.value }))}
              placeholder={'requests\nopenpyxl'}
              rows={3}
              spellCheck={false}
            />
          </div>

          {formError && (
            <div className="alert alert-error">{formError}</div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', paddingTop: '4px' }}>
            <button type="button" onClick={() => { setShowModal(false); setEditingPlugin(null); }} className="btn btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={registerMutation.isPending || editMutation.isPending} className="btn btn-primary">
              {editingPlugin
                ? (editMutation.isPending ? 'Saving...' : 'Save Changes')
                : (registerMutation.isPending ? 'Registering...' : 'Register Plugin')}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
