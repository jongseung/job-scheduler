import { useState, useCallback, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ReactFlow,
  Handle,
  Position,
  addEdge,
  useNodesState,
  useEdgesState,
  Controls,
  Background,
  MiniMap,
  type Connection,
  type Node,
  type Edge,
  type NodeMouseHandler,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { api } from '../api/client';
import type { Workflow, WorkflowStep, ErrorPolicy, PluginMetadata, WorkflowStatus, NotificationConfig } from '../api/client';
import { useJobEvents, getSocket } from '../hooks/useJobEvents';

// ─── Node data ───────────────────────────────────────────────────────────────

interface StepNodeData extends Record<string, unknown> {
  stepId: string;
  pluginName: string;
  pluginLabel: string;
  parameters: Record<string, unknown>;
  notes?: string;
  errorPolicy?: ErrorPolicy;
  borderColor?: string;
}

interface WorkflowExecution {
  id: string;
  workflowId: string;
  status: WorkflowStatus;
  stepStatuses: Record<string, string>;
  startTime?: string;
  endTime?: string;
  durationMs?: number;
  error?: string;
  createdAt: string;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const DEFAULT_ERROR_POLICY: ErrorPolicy = {
  retryCount: 0,
  retryDelayMs: 0,
  onFailure: 'stop_workflow',
};

function makeStepId(count: number): string {
  return `step-${count + 1}`;
}

function stepsToGraph(steps: WorkflowStep[]): {
  nodes: Node<StepNodeData>[];
  edges: Edge[];
} {
  // Compute depth for each step (DAG layer) for left-to-right layout
  const depthMap = new Map<string, number>();
  const computeDepth = (stepId: string, visited: Set<string> = new Set()): number => {
    if (depthMap.has(stepId)) return depthMap.get(stepId)!;
    if (visited.has(stepId)) return 0;
    visited.add(stepId);
    const step = steps.find((s) => s.id === stepId);
    if (!step || step.dependsOn.length === 0) { depthMap.set(stepId, 0); return 0; }
    const maxParent = Math.max(...step.dependsOn.map((d) => computeDepth(d, visited)));
    const depth = maxParent + 1;
    depthMap.set(stepId, depth);
    return depth;
  };
  steps.forEach((s) => computeDepth(s.id));

  // Group steps by depth layer
  const layers = new Map<number, string[]>();
  steps.forEach((s) => {
    const d = depthMap.get(s.id) ?? 0;
    if (!layers.has(d)) layers.set(d, []);
    layers.get(d)!.push(s.id);
  });

  const nodes: Node<StepNodeData>[] = steps.map((s) => {
    const depth = depthMap.get(s.id) ?? 0;
    const layer = layers.get(depth) ?? [s.id];
    const indexInLayer = layer.indexOf(s.id);
    return {
    id: s.id,
    position: { x: 100 + depth * 280, y: 80 + indexInLayer * 140 },
    data: {
      stepId: s.id,
      pluginName: s.pluginName,
      pluginLabel: s.pluginName,
      parameters: s.parameters ?? {},
      notes: (s as WorkflowStep & { notes?: string }).notes ?? '',
      errorPolicy: s.errorPolicy ?? DEFAULT_ERROR_POLICY,
      borderColor: '#d1d5db',
    },
  };
  });

  const edges: Edge[] = steps.flatMap((s) =>
    s.dependsOn.map((dep) => ({
      id: `${dep}->${s.id}`,
      source: dep,
      target: s.id,
      animated: true,
      style: { stroke: 'var(--primary)', strokeWidth: 2 },
      label: 'data →',
      labelStyle: { fontSize: 10, fontWeight: 500, fill: 'var(--text-muted)' },
      labelBgStyle: { fill: 'var(--bg-secondary)', fillOpacity: 0.9 },
      labelBgPadding: [4, 6] as [number, number],
      labelBgBorderRadius: 4,
    })),
  );

  return { nodes, edges };
}

function graphToSteps(
  nodes: Node<StepNodeData>[],
  edges: Edge[],
): WorkflowStep[] {
  return nodes.map((n) => {
    const data = n.data as StepNodeData;
    const dependsOn = edges
      .filter((e) => e.target === n.id)
      .map((e) => e.source);

    const inputMapping =
      dependsOn.length === 1
        ? { fromStepId: dependsOn[0], mappings: {} }
        : undefined;

    const step: WorkflowStep & { notes?: string } = {
      id: data.stepId,
      pluginName: data.pluginName,
      parameters: data.parameters ?? {},
      dependsOn,
      errorPolicy: data.errorPolicy ?? DEFAULT_ERROR_POLICY,
      notes: data.notes,
    };
    if (inputMapping) {
      (step as WorkflowStep & { inputMapping?: unknown }).inputMapping = inputMapping;
    }
    return step;
  });
}

function getStepBorderColor(status: string | undefined): string {
  switch (status) {
    case 'completed': return '#10b981';
    case 'failed':    return '#ef4444';
    case 'running':   return '#3b82f6';
    default:          return '#d1d5db';
  }
}

// ─── Custom node ─────────────────────────────────────────────────────────────

function StepNode({
  data,
  selected,
}: {
  data: StepNodeData;
  selected: boolean;
}) {
  const borderColor = data.borderColor ?? (selected ? '#3b82f6' : '#d1d5db');
  const isRunning = data.borderColor === '#3b82f6';
  const isCompleted = data.borderColor === '#10b981';
  const isFailed = data.borderColor === '#ef4444';

  return (
    <div
      style={{
        padding: '12px 16px',
        background: selected ? 'var(--primary-light)' : 'var(--bg)',
        border: `2px solid ${selected && !data.borderColor ? 'var(--primary)' : borderColor}`,
        borderRadius: 'var(--radius)',
        minWidth: '180px',
        boxShadow: selected ? '0 0 0 3px rgba(79,70,229,0.15)' : 'var(--shadow-sm)',
        cursor: 'pointer',
        animation: isRunning ? 'nodePulse 1.5s infinite' : undefined,
        position: 'relative',
      }}
    >
      <Handle
        type="target"
        position={Position.Left}
        style={{ width: 10, height: 10, background: borderColor, border: '2px solid var(--bg)', left: -6 }}
      />
      <div className="mono" style={{ fontSize: '0.625rem', color: 'var(--text-muted)', marginBottom: 2 }}>
        {data.stepId}
      </div>
      <div style={{ fontSize: '0.875rem', fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '5px' }}>
        {isCompleted && <span style={{ color: '#10b981', fontSize: '1rem' }}>✓</span>}
        {isFailed && <span style={{ color: '#ef4444', fontSize: '1rem' }}>✗</span>}
        {isRunning && <span className="spinner" style={{ width: 12, height: 12 }} />}
        {data.pluginLabel || data.pluginName}
      </div>
      {data.notes && (
        <div style={{ fontSize: '0.6875rem', color: 'var(--text-muted)', marginTop: 4, fontStyle: 'italic' }}>
          {data.notes}
        </div>
      )}
      <Handle
        type="source"
        position={Position.Right}
        style={{ width: 10, height: 10, background: 'var(--primary)', border: '2px solid var(--bg)', right: -6 }}
      />
    </div>
  );
}

const nodeTypes = { stepNode: StepNode };

// ─── Parameter form ──────────────────────────────────────────────────────────

function ParamForm({
  schema,
  values,
  onChange,
}: {
  schema: Record<string, unknown>;
  values: Record<string, unknown>;
  onChange: (updated: Record<string, unknown>) => void;
}) {
  const properties =
    (schema as { properties?: Record<string, { type?: string; description?: string }> })
      ?.properties ?? {};

  const keys = Object.keys(properties);

  if (keys.length === 0) {
    return (
      <div style={{ fontSize: '0.8rem', color: 'var(--fg-subtle)', fontStyle: 'italic' }}>
        No parameters for this plugin.
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {keys.map((key) => {
        const field = properties[key];
        const currentVal = values[key] ?? '';
        return (
          <div key={key} className="field" style={{ marginBottom: 0 }}>
            <label className="field-label" style={{ fontSize: '0.75rem' }}>
              {key}
              {field?.description && (
                <span style={{ fontWeight: 400, color: 'var(--fg-subtle)', marginLeft: '4px' }}>
                  — {field.description}
                </span>
              )}
            </label>
            <input
              className="input"
              value={String(currentVal)}
              onChange={(e) => onChange({ ...values, [key]: e.target.value })}
              style={{ fontSize: '0.8125rem' }}
            />
          </div>
        );
      })}
    </div>
  );
}

// ─── Small reusable field label ───────────────────────────────────────────────

function FieldLabel({ children }: { children: React.ReactNode }) {
  return <label className="field-label" style={{ fontSize: '0.75rem' }}>{children}</label>;
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function WorkflowEditorPage() {
  const { workflowId } = useParams<{ workflowId?: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const isNew = !workflowId || workflowId === 'new';
  useJobEvents();

  const [name, setName] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [scheduleStr, setScheduleStr] = useState('');

  const [notification, setNotification] = useState<NotificationConfig>({
    enabled: false,
    onFailure: true,
    onSuccess: false,
  });

  const [nodes, setNodes, onNodesChange] = useNodesState<Node<StepNodeData>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [initialized, setInitialized] = useState(false);

  const stepCounterRef = useRef(0);

  const [addPanelOpen, setAddPanelOpen] = useState(false);
  const [selectedPluginName, setSelectedPluginName] = useState('');

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const [activeExecutionId, setActiveExecutionId] = useState<string | null>(null);
  const [activeExecution, setActiveExecution] = useState<WorkflowExecution | null>(null);

  // ── Queries ──────────────────────────────────────────────────────────────

  const { data: plugins } = useQuery<PluginMetadata[]>({
    queryKey: ['plugins'],
    queryFn: () => api.get<PluginMetadata[]>('/plugins'),
  });

  const { isLoading: wfLoading } = useQuery<Workflow>({
    queryKey: ['workflows', workflowId],
    queryFn: () => api.get<Workflow>(`/workflows/${workflowId}`),
    enabled: !isNew,
  });

  const { data: wfData } = useQuery<Workflow>({
    queryKey: ['workflows', workflowId],
    queryFn: () => api.get<Workflow>(`/workflows/${workflowId}`),
    enabled: !isNew,
  });

  useEffect(() => {
    if (!wfData || initialized) return;
    setName(wfData.name);
    setEnabled(wfData.enabled);
    if (wfData.schedule?.type === 'cron' && wfData.schedule.cronExpression) {
      setScheduleStr(wfData.schedule.cronExpression);
    }
    if (wfData.notification) {
      setNotification(wfData.notification);
    }
    const { nodes: wfNodes, edges: wfEdges } = stepsToGraph(wfData.steps);
    setNodes(wfNodes);
    setEdges(wfEdges);
    stepCounterRef.current = wfData.steps.length;
    setInitialized(true);
  }, [wfData, initialized, setNodes, setEdges]);

  // ── Execution tracking via Socket.IO ────────────────────────────────────

  useEffect(() => {
    if (!activeExecutionId) return;

    // Fetch latest execution status when Socket.IO triggers query invalidation
    const fetchExecution = async () => {
      try {
        const execs = await api.get<WorkflowExecution[]>(`/workflows/${workflowId}/executions?limit=1`);
        const exec = execs?.[0];
        if (!exec) return;
        setActiveExecution(exec);
        if (exec.status === 'completed' || exec.status === 'failed' || exec.status === 'partially_failed') {
          setActiveExecutionId(null);
          void qc.invalidateQueries({ queryKey: ['workflows', workflowId, 'executions'] });
        }
      } catch {
        // ignore
      }
    };

    // Subscribe to relevant socket events
    const socket = getSocket();

    const handler = () => { void fetchExecution(); };
    socket.on('job:status-change', handler);
    socket.on('workflow:step-change', handler);

    // Initial fetch
    void fetchExecution();

    return () => {
      socket.off('job:status-change', handler);
      socket.off('workflow:step-change', handler);
    };
  }, [activeExecutionId, workflowId, qc]);

  // ── Color nodes by step status ────────────────────────────────────────

  useEffect(() => {
    if (!activeExecution) return;
    setNodes((nds) =>
      nds.map((n) => {
        const stepStatus = activeExecution.stepStatuses?.[n.data.stepId as string];
        const borderColor = getStepBorderColor(stepStatus);
        return { ...n, data: { ...n.data, borderColor } };
      }),
    );
  }, [activeExecution, setNodes]);

  useEffect(() => {
    if (activeExecutionId) return;
    setNodes((nds) =>
      nds.map((n) => ({ ...n, data: { ...n.data, borderColor: '#d1d5db' } })),
    );
  }, [activeExecutionId, setNodes]);

  // ── Mutations ─────────────────────────────────────────────────────────────

  const saveMutation = useMutation({
    mutationFn: (payload: Omit<Workflow, 'id' | 'createdAt' | 'updatedAt'>) =>
      isNew
        ? api.post<Workflow>('/workflows', payload)
        : api.put<Workflow>(`/workflows/${workflowId}`, payload),
    onSuccess: (data) => {
      void qc.invalidateQueries({ queryKey: ['workflows'] });
      if (isNew) {
        navigate(`/workflows/${data.id}`);
      }
    },
  });

  const runMutation = useMutation({
    mutationFn: () =>
      api.post<{ workflowExecutionId: string; status: string }>(
        `/workflows/${workflowId}/run`,
      ),
    onSuccess: (data) => {
      if (data?.workflowExecutionId) {
        setActiveExecution(null);
        setActiveExecutionId(data.workflowExecutionId);
      }
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () => api.post(`/workflows/${workflowId}/cancel`),
    onSuccess: () => {
      setActiveExecutionId(null);
      setActiveExecution(null);
      void qc.invalidateQueries({ queryKey: ['workflows', workflowId, 'executions'] });
    },
  });

  const cloneMutation = useMutation({
    mutationFn: () => api.post<Workflow>(`/workflows/${workflowId}/clone`),
    onSuccess: (data) => {
      void qc.invalidateQueries({ queryKey: ['workflows'] });
      navigate(`/workflows/${data.id}`);
    },
  });

  const handleExport = async () => {
    try {
      const blob = await fetch(`/api/workflows/${workflowId}/export`, {
        headers: { 'X-API-Key': localStorage.getItem('job-scheduler-api-key') || '' },
      }).then((r) => r.blob());
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `workflow-${workflowId}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert('Export failed: ' + (err instanceof Error ? err.message : 'Unknown error'));
    }
  };

  // ── Graph callbacks ───────────────────────────────────────────────────────

  const onConnect = useCallback(
    (connection: Connection) =>
      setEdges((eds) => addEdge({ ...connection, animated: true }, eds)),
    [setEdges],
  );

  const onNodeClick: NodeMouseHandler = useCallback((_event, node) => {
    setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
  }, []);

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedNodeId) {
        setNodes((nds) => nds.filter((n) => n.id !== selectedNodeId));
        setEdges((eds) =>
          eds.filter(
            (edge) => edge.source !== selectedNodeId && edge.target !== selectedNodeId,
          ),
        );
        setSelectedNodeId(null);
      }
    },
    [selectedNodeId, setNodes, setEdges],
  );

  // ── Add step ──────────────────────────────────────────────────────────────

  const handleAddStep = () => {
    if (!selectedPluginName) return;
    const plugin = plugins?.find((p) => p.name === selectedPluginName);
    const stepId = makeStepId(stepCounterRef.current);
    stepCounterRef.current += 1;

    const newNode: Node<StepNodeData> = {
      id: stepId,
      type: 'stepNode',
      position: {
        x: 120 + (nodes.length % 4) * 220,
        y: 80 + Math.floor(nodes.length / 4) * 160,
      },
      data: {
        stepId,
        pluginName: selectedPluginName,
        pluginLabel: plugin?.description ? `${selectedPluginName}` : selectedPluginName,
        parameters: {},
        notes: '',
        errorPolicy: { ...DEFAULT_ERROR_POLICY },
        borderColor: '#d1d5db',
      },
    };

    setNodes((nds) => [...nds, newNode]);
    setAddPanelOpen(false);
    setSelectedPluginName('');
    setSelectedNodeId(stepId);
  };

  // ── Parameter update ──────────────────────────────────────────────────────

  const updateNodeParams = (nodeId: string, params: Record<string, unknown>) => {
    setNodes((nds) =>
      nds.map((n) =>
        n.id === nodeId
          ? { ...n, data: { ...(n.data as StepNodeData), parameters: params } }
          : n,
      ),
    );
  };

  const updateNodeField = (nodeId: string, field: Partial<StepNodeData>) => {
    setNodes((nds) =>
      nds.map((n) =>
        n.id === nodeId
          ? { ...n, data: { ...(n.data as StepNodeData), ...field } }
          : n,
      ),
    );
  };

  // ── Save ──────────────────────────────────────────────────────────────────

  const handleSave = () => {
    const steps = graphToSteps(nodes, edges);
    const schedule = scheduleStr.trim() ? { type: 'cron' as const, cronExpression: scheduleStr.trim() } : undefined;
    saveMutation.mutate({ name, enabled, steps, notification, schedule });
  };

  // ── Derived ───────────────────────────────────────────────────────────────

  const selectedNode = nodes.find((n) => n.id === selectedNodeId);
  const selectedNodeData = selectedNode?.data as StepNodeData | undefined;
  const selectedPlugin = plugins?.find((p) => p.name === selectedNodeData?.pluginName);

  const execStatus = activeExecution?.status ?? null;
  const isRunning = !!activeExecutionId || execStatus === 'running';
  const execCompleted = !activeExecutionId && execStatus === 'completed';
  const execFailed =
    !activeExecutionId &&
    (execStatus === 'failed' || execStatus === 'partially_failed');

  if (!isNew && wfLoading && !initialized) {
    return (
      <div >
        <div className="empty-state">
          <div className="spinner" style={{ margin: '0 auto 12px' }} />
          <p className="empty-state-desc">Loading workflow...</p>
        </div>
      </div>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div
      style={{ display: 'flex', flexDirection: 'column', height: '100%' }}
      onKeyDown={onKeyDown}
      tabIndex={-1}
    >
      <style>{`
        @keyframes nodePulse {
          0%, 100% { box-shadow: 0 0 0 3px rgba(79,70,229,0.25); }
          50% { box-shadow: 0 0 0 6px rgba(79,70,229,0.08); }
        }
      `}</style>

      {/* ── Top toolbar ── */}
      <div
        style={{
          padding: '10px 20px',
          background: 'var(--bg)',
          borderBottom: '1px solid var(--border)',
          display: 'flex',
          gap: '10px',
          alignItems: 'center',
          flexShrink: 0,
        }}
      >
        <button
          className="btn btn-ghost btn-sm"
          onClick={() => navigate('/workflows')}
          style={{ marginRight: '4px', padding: '6px 10px' }}
          title="워크플로우 목록"
        >
          &larr; List
        </button>
        <input
          className="input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Workflow name"
          style={{ width: '200px' }}
        />
        <input
          className="input mono"
          value={scheduleStr}
          onChange={(e) => setScheduleStr(e.target.value)}
          placeholder="스케줄 (예: */30 * * * *)"
          title="Cron 표현식 — 비워두면 수동 실행만"
          style={{ width: '180px', fontSize: '0.75rem' }}
        />
        {scheduleStr && (
          <span className="badge badge-info" style={{ fontSize: '0.625rem' }}>스케줄</span>
        )}
        <button
          type="button"
          className={`btn btn-sm ${enabled ? 'btn-primary' : 'btn-outline'}`}
          onClick={() => setEnabled(!enabled)}
        >
          {enabled ? 'Active' : 'Inactive'}
        </button>

        <div style={{ marginLeft: 'auto', display: 'flex', gap: '8px', alignItems: 'center' }}>
          {/* Add Step dropdown */}
          <div style={{ position: 'relative' }}>
            <button
              onClick={() => setAddPanelOpen((v) => !v)}
              className="btn btn-outline btn-sm"
            >
              + Add Step
            </button>

            {addPanelOpen && (
              <div className="card" style={{
                position: 'absolute',
                top: '36px',
                right: 0,
                zIndex: 100,
                minWidth: '240px',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
                boxShadow: 'var(--shadow-lg)',
              }}>
                <div className="field-label">Select Plugin</div>
                <select
                  className="select"
                  value={selectedPluginName}
                  onChange={(e) => setSelectedPluginName(e.target.value)}
                >
                  <option value="">-- choose plugin --</option>
                  {(plugins ?? []).map((p) => (
                    <option key={p.name} value={p.name}>{p.name}</option>
                  ))}
                </select>

                {selectedPluginName && (
                  <div className="field-hint" style={{ background: 'var(--bg-subtle)', padding: '6px 8px', borderRadius: 'var(--radius-sm)', marginTop: 0 }}>
                    {plugins?.find((p) => p.name === selectedPluginName)?.description ?? ''}
                  </div>
                )}

                <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                  <button
                    onClick={() => { setAddPanelOpen(false); setSelectedPluginName(''); }}
                    className="btn btn-secondary btn-sm"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleAddStep}
                    disabled={!selectedPluginName}
                    className="btn btn-primary btn-sm"
                  >
                    Add
                  </button>
                </div>
              </div>
            )}
          </div>

          {!isNew && (
            <>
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
            </>
          )}

          {!isNew && (
            <>
              <button
                onClick={() => runMutation.mutate()}
                disabled={runMutation.isPending || isRunning}
                className="btn btn-primary btn-sm"
                style={{ background: runMutation.isPending || isRunning ? undefined : 'var(--success)' }}
              >
                {runMutation.isPending ? 'Starting...' : isRunning ? 'Running...' : 'Run'}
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
            </>
          )}

          <button
            onClick={handleSave}
            disabled={saveMutation.isPending || !name.trim()}
            className="btn btn-primary btn-sm"
          >
            {saveMutation.isPending ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>

      {/* ── Notification config row ── */}
      <div
        style={{
          padding: '8px 20px',
          background: 'var(--bg-subtle)',
          borderBottom: '1px solid var(--border)',
          display: 'flex',
          alignItems: 'center',
          gap: '16px',
          flexShrink: 0,
          flexWrap: 'wrap',
        }}
      >
        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', fontWeight: 600, color: 'var(--fg)', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={notification.enabled}
            onChange={(e) => setNotification((n) => ({ ...n, enabled: e.target.checked }))}
          />
          Enable notifications
        </label>

        {notification.enabled && (
          <>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', color: 'var(--fg-muted)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={notification.onFailure}
                onChange={(e) => setNotification((n) => ({ ...n, onFailure: e.target.checked }))}
              />
              On failure
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', color: 'var(--fg-muted)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={notification.onSuccess}
                onChange={(e) => setNotification((n) => ({ ...n, onSuccess: e.target.checked }))}
              />
              On success
            </label>
            <input
              className="input"
              value={notification.chatId ?? ''}
              onChange={(e) => setNotification((n) => ({ ...n, chatId: e.target.value }))}
              placeholder="수신자 ID / Chat ID"
              style={{ width: '240px' }}
            />
          </>
        )}
      </div>

      {/* ── Status banners ── */}
      {saveMutation.isError && (
        <div className="alert alert-error" style={{ borderRadius: 0, marginBottom: 0 }}>
          Save failed: {(saveMutation.error as Error).message}
        </div>
      )}

      {isRunning && activeExecutionId && (
        <div className="alert alert-info" style={{ borderRadius: 0, marginBottom: 0 }}>
          <span className="spinner" style={{ width: '12px', height: '12px', flexShrink: 0 }} />
          Workflow running —{' '}
          <span className="mono">{activeExecutionId.slice(0, 12)}...</span>
          <span style={{ opacity: 0.7, marginLeft: '4px' }}>Polling every 2s...</span>
        </div>
      )}

      {execCompleted && activeExecution && (
        <div className="alert alert-success" style={{ borderRadius: 0, marginBottom: 0 }}>
          Workflow completed successfully
          {activeExecution.durationMs !== undefined && (
            <span style={{ opacity: 0.8 }}> — {(activeExecution.durationMs / 1000).toFixed(1)}s</span>
          )}
        </div>
      )}

      {execFailed && activeExecution && (
        <div className="alert alert-error" style={{ borderRadius: 0, marginBottom: 0 }}>
          Workflow {activeExecution.status === 'partially_failed' ? 'partially failed' : 'failed'}
          {activeExecution.error && `: ${activeExecution.error}`}
          {Object.entries(activeExecution.stepStatuses ?? {}).some(([, s]) => s === 'failed') && (
            <span style={{ marginLeft: '8px', opacity: 0.8 }}>
              (Failed steps:{' '}
              {Object.entries(activeExecution.stepStatuses)
                .filter(([, s]) => s === 'failed')
                .map(([stepId]) => stepId)
                .join(', ')}
              )
            </span>
          )}
        </div>
      )}

      {/* ── Main area ── */}
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
        {/* Flow canvas */}
        <div style={{ flex: 1, position: 'relative' }}>
          <ReactFlow
            nodes={nodes.map((n) => ({ ...n, type: 'stepNode', selected: n.id === selectedNodeId }))}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={onNodeClick}
            nodeTypes={nodeTypes}
            fitView
            deleteKeyCode={null}
          >
            <Background />
            <Controls />
            <MiniMap />
          </ReactFlow>

          {nodes.length === 0 && (
            <div
              style={{
                position: 'absolute',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                pointerEvents: 'none',
                textAlign: 'center',
                color: 'var(--fg-subtle)',
              }}
            >
              <div style={{ fontSize: '0.9rem' }}>Click "+ Add Step" to start building your workflow.</div>
              <div style={{ fontSize: '0.8rem', marginTop: '6px', color: 'var(--fg-subtle)' }}>
                Draw edges between steps to set dependencies.
              </div>
            </div>
          )}
        </div>

        {/* ── Right panel: step config ── */}
        {selectedNodeData && (
          <div
            style={{
              width: '300px',
              borderLeft: '1px solid var(--border)',
              background: 'var(--bg)',
              padding: '16px',
              overflowY: 'auto',
              flexShrink: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 700, fontSize: '0.875rem' }}>Step Config</span>
              <button onClick={() => setSelectedNodeId(null)} className="btn btn-ghost btn-sm" style={{ padding: '2px 6px' }}>
                ×
              </button>
            </div>

            <div className="card" style={{ padding: '10px 12px', background: 'var(--bg-subtle)' }}>
              <div className="mono" style={{ fontSize: '0.6875rem', color: 'var(--fg-subtle)', marginBottom: '2px' }}>
                {selectedNodeData.stepId}
              </div>
              <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{selectedNodeData.pluginName}</div>
              {selectedPlugin?.description && (
                <div className="field-hint" style={{ marginTop: '4px' }}>{selectedPlugin.description}</div>
              )}
            </div>

            <div className="divider" style={{ margin: 0 }} />

            <div>
              <div className="field-label" style={{ marginBottom: '8px' }}>Parameters</div>
              <ParamForm
                schema={selectedPlugin?.parameterSchema ?? {}}
                values={selectedNodeData.parameters}
                onChange={(updated) => updateNodeParams(selectedNodeId!, updated)}
              />
            </div>

            <div className="divider" style={{ margin: 0 }} />

            <div className="field" style={{ marginBottom: 0 }}>
              <FieldLabel>Description / Notes</FieldLabel>
              <textarea
                className="textarea"
                value={(selectedNodeData.notes as string) ?? ''}
                onChange={(e) => updateNodeField(selectedNodeId!, { notes: e.target.value })}
                placeholder="Optional notes about this step..."
                rows={3}
              />
            </div>

            <div className="divider" style={{ margin: 0 }} />

            <div>
              <div className="field-label" style={{ marginBottom: '10px' }}>Error Policy</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <FieldLabel>Retry count</FieldLabel>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    value={(selectedNodeData.errorPolicy as ErrorPolicy)?.retryCount ?? 0}
                    onChange={(e) =>
                      updateNodeField(selectedNodeId!, {
                        errorPolicy: {
                          ...(selectedNodeData.errorPolicy as ErrorPolicy ?? DEFAULT_ERROR_POLICY),
                          retryCount: Number(e.target.value),
                        },
                      })
                    }
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <FieldLabel>Retry delay (seconds)</FieldLabel>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    value={Math.round(((selectedNodeData.errorPolicy as ErrorPolicy)?.retryDelayMs ?? 0) / 1000)}
                    onChange={(e) =>
                      updateNodeField(selectedNodeId!, {
                        errorPolicy: {
                          ...(selectedNodeData.errorPolicy as ErrorPolicy ?? DEFAULT_ERROR_POLICY),
                          retryDelayMs: Number(e.target.value) * 1000,
                        },
                      })
                    }
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <FieldLabel>On failure</FieldLabel>
                  <select
                    className="select"
                    value={(selectedNodeData.errorPolicy as ErrorPolicy)?.onFailure ?? 'stop_workflow'}
                    onChange={(e) =>
                      updateNodeField(selectedNodeId!, {
                        errorPolicy: {
                          ...(selectedNodeData.errorPolicy as ErrorPolicy ?? DEFAULT_ERROR_POLICY),
                          onFailure: e.target.value as ErrorPolicy['onFailure'],
                        },
                      })
                    }
                  >
                    <option value="stop_workflow">Stop workflow</option>
                    <option value="continue_next">Continue next</option>
                    <option value="retry_then_stop">Retry then stop</option>
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <FieldLabel>Timeout (seconds, 0 = none)</FieldLabel>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    value={
                      (selectedNodeData.errorPolicy as ErrorPolicy & { timeoutMs?: number })?.timeoutMs
                        ? Math.round(
                            ((selectedNodeData.errorPolicy as ErrorPolicy & { timeoutMs?: number }).timeoutMs ?? 0) / 1000,
                          )
                        : 0
                    }
                    onChange={(e) => {
                      const base = (selectedNodeData.errorPolicy as (ErrorPolicy & { timeoutMs?: number })) ?? DEFAULT_ERROR_POLICY;
                      const ms = Number(e.target.value) * 1000 || undefined;
                      updateNodeField(selectedNodeId!, {
                        errorPolicy: { ...base, timeoutMs: ms } as ErrorPolicy,
                      });
                    }}
                  />
                </div>
              </div>
            </div>

            {edges.filter((e) => e.target === selectedNodeId).length > 0 && (
              <>
                <div className="divider" style={{ margin: 0 }} />
                <div>
                  <div className="field-label" style={{ marginBottom: '6px' }}>Depends On</div>
                  {edges
                    .filter((e) => e.target === selectedNodeId)
                    .map((e) => {
                      const srcNode = nodes.find((n) => n.id === e.source);
                      const srcData = srcNode?.data as StepNodeData | undefined;
                      return (
                        <div key={e.id} className="mono" style={{ fontSize: '0.8rem', color: 'var(--accent)', padding: '2px 0' }}>
                          {srcData?.stepId ?? e.source}
                        </div>
                      );
                    })}
                </div>
              </>
            )}

            <div className="divider" style={{ margin: 0 }} />
            <div className="field-hint">Press Delete/Backspace to remove this step.</div>
          </div>
        )}
      </div>
    </div>
  );
}
