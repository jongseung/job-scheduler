import { useState } from 'react';
import CronInput from './CronInput';
import DataDestinationForm from './DataDestinationForm';
import type { Job, ScheduleConfig, NotificationConfig, DataDestination } from '../api/client';

interface JsonSchemaProperty {
  type: string;
  title?: string;
  description?: string;
  default?: unknown;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
}

interface JsonSchema {
  type: string;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
}

export interface JobFormData {
  name: string;
  pluginName: string;
  schedule: ScheduleConfig | undefined;
  parameters: Record<string, unknown>;
  saveResults: boolean;
  notification?: NotificationConfig;
  dataDestination?: DataDestination;
  tags?: string[];
  group?: string;
}

interface Props {
  initialData?: Partial<Job>;
  parameterSchema?: JsonSchema;
  plugins?: { id: string; name: string }[];
  onSubmit: (data: JobFormData) => void;
  onCancel: () => void;
  isLoading?: boolean;
  onPluginChange?: (pluginName: string) => void;
}

function scheduleToString(schedule: ScheduleConfig | undefined): string {
  if (!schedule) return '';
  if (schedule.type === 'cron') return schedule.cronExpression ?? '';
  if (schedule.type === 'once') return schedule.runAt ?? '';
  return '';
}

function stringToSchedule(value: string): ScheduleConfig | undefined {
  if (!value.trim()) return undefined;
  return { type: 'cron', cronExpression: value.trim() };
}

export default function JobForm({
  initialData,
  parameterSchema,
  plugins = [],
  onSubmit,
  onCancel,
  isLoading,
  onPluginChange,
}: Props) {
  const [name, setName] = useState(initialData?.name ?? '');
  const [pluginName, setPluginName] = useState(initialData?.pluginName ?? '');
  const [scheduleStr, setScheduleStr] = useState(scheduleToString(initialData?.schedule));
  const [parameters, setParameters] = useState<Record<string, unknown>>(
    (initialData?.parameters as Record<string, unknown>) ?? {},
  );
  const [saveResults, setSaveResults] = useState(initialData?.saveResults !== false);
  const [tagsStr, setTagsStr] = useState((initialData?.tags ?? []).join(', '));
  const [group, setGroup] = useState(initialData?.group ?? '');
  const [notifEnabled, setNotifEnabled] = useState(initialData?.notification?.enabled ?? false);
  const [notifOnFailure, setNotifOnFailure] = useState(
    initialData?.notification?.onFailure ?? true,
  );
  const [notifOnSuccess, setNotifOnSuccess] = useState(
    initialData?.notification?.onSuccess ?? false,
  );
  const [notifChatId, setNotifChatId] = useState(initialData?.notification?.chatId ?? '');
  const [dataDestination, setDataDestination] = useState<DataDestination | undefined>(
    initialData?.dataDestination,
  );

  const handleParamChange = (key: string, value: unknown) => {
    setParameters((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      alert('Job name is required');
      return;
    }
    const tags = tagsStr
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const notification: NotificationConfig | undefined = notifEnabled
      ? {
          enabled: true,
          onFailure: notifOnFailure,
          onSuccess: notifOnSuccess,
          chatId: notifChatId || undefined,
        }
      : undefined;
    // Convert parameter values to correct types based on schema
    const schema = parameterSchema as JsonSchema | undefined;
    const typedParams: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(parameters)) {
      const prop = schema?.properties?.[key];
      if (prop?.type === 'number' || prop?.type === 'integer') {
        typedParams[key] = Number(val);
      } else if (prop?.type === 'boolean') {
        typedParams[key] = Boolean(val);
      } else {
        typedParams[key] = val;
      }
    }
    onSubmit({
      name,
      pluginName,
      schedule: stringToSchedule(scheduleStr),
      parameters: typedParams,
      saveResults,
      notification,
      dataDestination,
      tags: tags.length > 0 ? tags : undefined,
      group: group.trim() || undefined,
    });
  };

  return (
    <form onSubmit={handleSubmit}>
      <div className="field">
        <label className="field-label">Name *</label>
        <input
          className="input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          placeholder="My Job"
        />
      </div>

      <div className="field">
        <label className="field-label">Plugin *</label>
        {plugins.length > 0 ? (
          <select
            className="select"
            value={pluginName}
            onChange={(e) => {
              setPluginName(e.target.value);
              onPluginChange?.(e.target.value);
            }}
            required
          >
            <option value="">Select a plugin...</option>
            {plugins.map((p) => (
              <option key={p.id} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
        ) : (
          <input
            className="input"
            value={pluginName}
            onChange={(e) => setPluginName(e.target.value)}
            required
            placeholder="plugin-name"
          />
        )}
      </div>

      <div className="field">
        <label className="field-label">Schedule (cron)</label>
        <CronInput value={scheduleStr} onChange={setScheduleStr} />
      </div>

      {parameterSchema?.properties && Object.keys(parameterSchema.properties).length > 0 && (
        <div style={{ marginBottom: '16px' }}>
          <div
            className="field-label"
            style={{ marginBottom: '12px', fontSize: '0.9375rem', color: 'var(--fg)' }}
          >
            Parameters
          </div>
          {Object.entries(parameterSchema.properties).map(([key, schema]) => {
            const required = parameterSchema.required?.includes(key);
            const currentVal = parameters[key];
            return (
              <div
                key={key}
                className="field"
                style={{ paddingLeft: '12px', borderLeft: '3px solid var(--border)' }}
              >
                <label className="field-label">
                  {schema.title ?? key}
                  {required && <span style={{ color: 'var(--error)' }}> *</span>}
                </label>
                {schema.description && (
                  <div className="field-hint" style={{ marginBottom: '4px', marginTop: 0 }}>
                    {schema.description}
                  </div>
                )}
                {schema.enum ? (
                  <select
                    className="select"
                    value={String(currentVal ?? '')}
                    onChange={(e) => handleParamChange(key, e.target.value)}
                    required={required}
                  >
                    <option value="">Select...</option>
                    {schema.enum.map((v) => (
                      <option key={String(v)} value={String(v)}>
                        {String(v)}
                      </option>
                    ))}
                  </select>
                ) : schema.type === 'boolean' ? (
                  <input
                    type="checkbox"
                    checked={Boolean(currentVal ?? false)}
                    onChange={(e) => handleParamChange(key, e.target.checked)}
                  />
                ) : schema.type === 'number' || schema.type === 'integer' ? (
                  <input
                    className="input"
                    type="number"
                    value={String(currentVal ?? schema.default ?? '')}
                    min={schema.minimum}
                    max={schema.maximum}
                    onChange={(e) => handleParamChange(key, Number(e.target.value))}
                    required={required}
                  />
                ) : (
                  <input
                    className="input"
                    type="text"
                    value={String(currentVal ?? schema.default ?? '')}
                    onChange={(e) => handleParamChange(key, e.target.value)}
                    required={required}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="field">
        <label className="field-label">Tags</label>
        <input
          className="input"
          value={tagsStr}
          onChange={(e) => setTagsStr(e.target.value)}
          placeholder="e.g. production, nightly, etl"
        />
        <div className="field-hint">Comma-separated list of tags</div>
      </div>

      <div className="field">
        <label className="field-label">Group</label>
        <input
          className="input"
          value={group}
          onChange={(e) => setGroup(e.target.value)}
          placeholder="e.g. data-pipeline"
          list="job-groups-list"
        />
        <datalist id="job-groups-list" />
      </div>

      <div className="card" style={{ marginBottom: '16px' }}>
        <div
          className="field-label"
          style={{ marginBottom: '10px', fontSize: '0.9375rem', color: 'var(--fg)' }}
        >
          Notifications
        </div>
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            cursor: 'pointer',
            marginBottom: '10px',
          }}
        >
          <input
            type="checkbox"
            checked={notifEnabled}
            onChange={(e) => setNotifEnabled(e.target.checked)}
          />
          <span style={{ fontSize: '0.875rem', color: 'var(--fg)' }}>Enable notifications</span>
        </label>
        {notifEnabled && (
          <div style={{ paddingLeft: '12px', borderLeft: '3px solid var(--border)' }}>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                cursor: 'pointer',
                marginBottom: '8px',
              }}
            >
              <input
                type="checkbox"
                checked={notifOnFailure}
                onChange={(e) => setNotifOnFailure(e.target.checked)}
              />
              <span style={{ fontSize: '0.875rem', color: 'var(--fg)' }}>Notify on failure</span>
            </label>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                cursor: 'pointer',
                marginBottom: '12px',
              }}
            >
              <input
                type="checkbox"
                checked={notifOnSuccess}
                onChange={(e) => setNotifOnSuccess(e.target.checked)}
              />
              <span style={{ fontSize: '0.875rem', color: 'var(--fg)' }}>Notify on success</span>
            </label>
            <div className="field">
              <label className="field-label">수신자</label>
              <div style={{ position: 'relative' }}>
                <input
                  className="input"
                  value={notifChatId}
                  onChange={(e) => setNotifChatId(e.target.value)}
                  placeholder="영문(수신자ID) 또는 숫자(Chat ID) 입력"
                  style={{ paddingRight: '100px' }}
                />
                {notifChatId && (
                  <span
                    style={{
                      position: 'absolute',
                      right: 8,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      fontSize: '0.6875rem',
                      fontWeight: 600,
                      padding: '2px 8px',
                      borderRadius: '100px',
                      background: /^\d+$/.test(notifChatId.trim())
                        ? 'var(--info-light)'
                        : 'var(--success-light)',
                      color: /^\d+$/.test(notifChatId.trim()) ? 'var(--info)' : 'var(--success)',
                    }}
                  >
                    {/^\d+$/.test(notifChatId.trim()) ? 'Chat ID' : '수신자 ID'}
                  </span>
                )}
              </div>
              <div className="field-hint">
                숫자만 입력 → 수신자 ID | 영문/혼합 → Chat ID (자동 감지)
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="field">
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={saveResults}
            onChange={(e) => setSaveResults(e.target.checked)}
          />
          <span style={{ fontSize: '0.875rem', color: 'var(--fg)' }}>Save results to database</span>
        </label>
      </div>

      <DataDestinationForm
        value={dataDestination}
        onChange={setDataDestination}
        disabled={isLoading}
      />

      <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end', paddingTop: '8px' }}>
        <button type="button" onClick={onCancel} className="btn btn-secondary">
          Cancel
        </button>
        <button type="submit" disabled={isLoading} className="btn btn-primary">
          {isLoading ? 'Saving...' : 'Save Job'}
        </button>
      </div>
    </form>
  );
}
