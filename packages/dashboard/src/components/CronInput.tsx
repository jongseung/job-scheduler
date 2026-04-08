import { useState, useEffect, useCallback } from 'react';

type ScheduleMode = 'interval' | 'daily' | 'weekly' | 'monthly' | 'custom';

interface ParsedSchedule {
  mode: ScheduleMode;
  intervalValue: number;
  intervalUnit: 'minutes' | 'hours';
  hour: number;
  minute: number;
  weekdays: boolean[];  // [Sun, Mon, Tue, Wed, Thu, Fri, Sat]
  monthDay: number;
  customExpr: string;
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function parseCronToSchedule(expr: string): ParsedSchedule {
  const defaults: ParsedSchedule = {
    mode: 'daily',
    intervalValue: 5,
    intervalUnit: 'minutes',
    hour: 9,
    minute: 0,
    weekdays: [false, true, true, true, true, true, false],
    monthDay: 1,
    customExpr: expr,
  };

  if (!expr || !expr.trim()) return defaults;
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return { ...defaults, mode: 'custom' };

  const [min, hour, dom, month, dow] = parts;

  // Interval: */N * * * * or 0 */N * * *
  if (min.startsWith('*/') && hour === '*' && dom === '*' && month === '*' && dow === '*') {
    return { ...defaults, mode: 'interval', intervalValue: parseInt(min.slice(2)) || 5, intervalUnit: 'minutes' };
  }
  if (min === '0' && hour.startsWith('*/') && dom === '*' && month === '*' && dow === '*') {
    return { ...defaults, mode: 'interval', intervalValue: parseInt(hour.slice(2)) || 1, intervalUnit: 'hours' };
  }

  const h = parseInt(hour);
  const m = parseInt(min);
  if (isNaN(h) || isNaN(m)) return { ...defaults, mode: 'custom' };

  // Monthly: M H D * *
  if (dom !== '*' && month === '*' && dow === '*') {
    return { ...defaults, mode: 'monthly', hour: h, minute: m, monthDay: parseInt(dom) || 1 };
  }

  // Weekly: M H * * 1,3,5
  if (dom === '*' && month === '*' && dow !== '*') {
    const days = [false, false, false, false, false, false, false];
    dow.split(',').forEach((d) => {
      const num = parseInt(d);
      if (num >= 0 && num <= 6) days[num] = true;
    });
    return { ...defaults, mode: 'weekly', hour: h, minute: m, weekdays: days };
  }

  // Daily: M H * * *
  if (dom === '*' && month === '*' && dow === '*') {
    return { ...defaults, mode: 'daily', hour: h, minute: m };
  }

  return { ...defaults, mode: 'custom' };
}

function scheduleToCron(s: ParsedSchedule): string {
  switch (s.mode) {
    case 'interval':
      return s.intervalUnit === 'minutes'
        ? `*/${s.intervalValue} * * * *`
        : `0 */${s.intervalValue} * * *`;
    case 'daily':
      return `${s.minute} ${s.hour} * * *`;
    case 'weekly': {
      const days = s.weekdays.map((on, i) => on ? i : -1).filter((i) => i >= 0);
      if (days.length === 0) return `${s.minute} ${s.hour} * * 1`;
      return `${s.minute} ${s.hour} * * ${days.join(',')}`;
    }
    case 'monthly':
      return `${s.minute} ${s.hour} ${s.monthDay} * *`;
    case 'custom':
      return s.customExpr;
  }
}

function describeSchedule(s: ParsedSchedule): string {
  switch (s.mode) {
    case 'interval':
      return `Every ${s.intervalValue} ${s.intervalUnit}`;
    case 'daily':
      return `Every day at ${String(s.hour).padStart(2, '0')}:${String(s.minute).padStart(2, '0')}`;
    case 'weekly': {
      const days = s.weekdays.map((on, i) => on ? DAY_LABELS[i] : '').filter(Boolean);
      return `${days.join(', ')} at ${String(s.hour).padStart(2, '0')}:${String(s.minute).padStart(2, '0')}`;
    }
    case 'monthly':
      return `${ordinal(s.monthDay)} of every month at ${String(s.hour).padStart(2, '0')}:${String(s.minute).padStart(2, '0')}`;
    case 'custom':
      return s.customExpr || 'No expression';
  }
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

interface Props {
  value: string;
  onChange: (value: string) => void;
}

const MODE_OPTIONS: { value: ScheduleMode; label: string }[] = [
  { value: 'interval', label: 'Interval' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'custom', label: 'Custom' },
];

const btnBase: React.CSSProperties = {
  padding: '4px 12px',
  fontSize: '0.8rem',
  border: '1px solid var(--border)',
  cursor: 'pointer',
  transition: 'all 0.15s',
  background: 'var(--bg)',
  color: 'var(--fg-muted)',
};

const btnActive: React.CSSProperties = {
  ...btnBase,
  background: 'var(--primary)',
  color: '#fff',
  borderColor: 'var(--primary)',
};

export default function CronInput({ value, onChange }: Props) {
  const [schedule, setSchedule] = useState<ParsedSchedule>(() => parseCronToSchedule(value));

  // Sync from external value changes (e.g. form reset)
  useEffect(() => {
    const parsed = parseCronToSchedule(value);
    if (scheduleToCron(parsed) !== scheduleToCron(schedule)) {
      setSchedule(parsed);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const update = useCallback((patch: Partial<ParsedSchedule>) => {
    setSchedule((prev) => {
      const next = { ...prev, ...patch };
      const cron = scheduleToCron(next);
      // Defer onChange to avoid setState-during-render
      queueMicrotask(() => onChange(cron));
      return next;
    });
  }, [onChange]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {/* Mode selector */}
      <div style={{ display: 'flex', gap: '0', borderRadius: 'var(--radius-sm)', overflow: 'hidden', width: 'fit-content' }}>
        {MODE_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => update({ mode: opt.value })}
            style={schedule.mode === opt.value ? btnActive : btnBase}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* Mode-specific controls */}
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
        {schedule.mode === 'interval' && (
          <>
            <span style={{ fontSize: '0.8125rem', color: 'var(--fg-muted)' }}>Every</span>
            <input
              type="number"
              className="input"
              min={1}
              max={schedule.intervalUnit === 'minutes' ? 59 : 23}
              value={schedule.intervalValue}
              onChange={(e) => update({ intervalValue: Math.max(1, parseInt(e.target.value) || 1) })}
              style={{ width: '70px', textAlign: 'center' }}
            />
            <select
              className="select"
              value={schedule.intervalUnit}
              onChange={(e) => update({ intervalUnit: e.target.value as 'minutes' | 'hours' })}
              style={{ width: 'auto' }}
            >
              <option value="minutes">minutes</option>
              <option value="hours">hours</option>
            </select>
          </>
        )}

        {schedule.mode === 'daily' && (
          <>
            <span style={{ fontSize: '0.8125rem', color: 'var(--fg-muted)' }}>Every day at</span>
            <TimeInput hour={schedule.hour} minute={schedule.minute} onChangeHour={(h) => update({ hour: h })} onChangeMinute={(m) => update({ minute: m })} />
          </>
        )}

        {schedule.mode === 'weekly' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ display: 'flex', gap: '4px' }}>
              {DAY_LABELS.map((label, i) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    const next = [...schedule.weekdays];
                    next[i] = !next[i];
                    update({ weekdays: next });
                  }}
                  style={{
                    ...btnBase,
                    borderRadius: 'var(--radius-sm)',
                    width: '40px',
                    textAlign: 'center',
                    padding: '4px 0',
                    ...(schedule.weekdays[i] ? { background: 'var(--primary)', color: '#fff', borderColor: 'var(--primary)' } : {}),
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <span style={{ fontSize: '0.8125rem', color: 'var(--fg-muted)' }}>at</span>
              <TimeInput hour={schedule.hour} minute={schedule.minute} onChangeHour={(h) => update({ hour: h })} onChangeMinute={(m) => update({ minute: m })} />
            </div>
          </div>
        )}

        {schedule.mode === 'monthly' && (
          <>
            <span style={{ fontSize: '0.8125rem', color: 'var(--fg-muted)' }}>Day</span>
            <input
              type="number"
              className="input"
              min={1}
              max={31}
              value={schedule.monthDay}
              onChange={(e) => update({ monthDay: Math.min(31, Math.max(1, parseInt(e.target.value) || 1)) })}
              style={{ width: '60px', textAlign: 'center' }}
            />
            <span style={{ fontSize: '0.8125rem', color: 'var(--fg-muted)' }}>of every month at</span>
            <TimeInput hour={schedule.hour} minute={schedule.minute} onChangeHour={(h) => update({ hour: h })} onChangeMinute={(m) => update({ minute: m })} />
          </>
        )}

        {schedule.mode === 'custom' && (
          <input
            className="input mono"
            type="text"
            value={schedule.customExpr}
            onChange={(e) => update({ customExpr: e.target.value })}
            placeholder="* * * * *"
            style={{ width: '200px' }}
          />
        )}
      </div>

      {/* Preview */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
        <span style={{ fontSize: '0.8rem', color: 'var(--fg-muted)' }}>
          {describeSchedule(schedule)}
        </span>
        <code style={{ fontSize: '0.75rem', color: 'var(--fg-subtle)', background: 'var(--bg-subtle)', padding: '2px 8px', borderRadius: '4px' }}>
          {scheduleToCron(schedule)}
        </code>
      </div>
    </div>
  );
}

function TimeInput({ hour, minute, onChangeHour, onChangeMinute }: {
  hour: number;
  minute: number;
  onChangeHour: (h: number) => void;
  onChangeMinute: (m: number) => void;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
      <input
        type="number"
        className="input"
        min={0}
        max={23}
        value={String(hour).padStart(2, '0')}
        onChange={(e) => onChangeHour(Math.min(23, Math.max(0, parseInt(e.target.value) || 0)))}
        style={{ width: '52px', textAlign: 'center' }}
      />
      <span style={{ fontWeight: 700, color: 'var(--fg-muted)' }}>:</span>
      <input
        type="number"
        className="input"
        min={0}
        max={59}
        value={String(minute).padStart(2, '0')}
        onChange={(e) => onChangeMinute(Math.min(59, Math.max(0, parseInt(e.target.value) || 0)))}
        style={{ width: '52px', textAlign: 'center' }}
      />
    </div>
  );
}
