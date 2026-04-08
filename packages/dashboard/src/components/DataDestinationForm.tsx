import type { DataDestination, DestinationDbType } from '../api/client';

interface Props {
  value: DataDestination | undefined;
  onChange: (dest: DataDestination | undefined) => void;
  disabled?: boolean;
}

export default function DataDestinationForm({ value, onChange, disabled }: Props) {
  const enabled = value?.enabled ?? false;

  const update = (partial: Partial<DataDestination>) => {
    onChange({
      enabled: true,
      dbType: 'mysql',
      connectionString: '',
      tableName: '',
      autoCreateTable: true,
      validateSchema: true,
      addTimestamp: true,
      ...value,
      ...partial,
    });
  };

  return (
    <div className="card" style={{ marginTop: '16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: enabled ? '16px' : 0 }}>
        <label className="field-label" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
          Data Destination
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '0.8125rem' }}>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => {
              if (e.target.checked) update({ enabled: true });
              else onChange(undefined);
            }}
            disabled={disabled}
          />
          결과를 외부 DB에 저장
        </label>
      </div>

      {enabled && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* DB Type */}
          <div className="field" style={{ margin: 0 }}>
            <label className="field-label">데이터베이스 유형</label>
            <select
              className="select"
              value={value?.dbType ?? 'mysql'}
              onChange={(e) => update({ dbType: e.target.value as DestinationDbType })}
              disabled={disabled}
            >
              <option value="mysql">MySQL</option>
              <option value="mssql">MSSQL (SQL Server)</option>
              <option value="postgresql">PostgreSQL</option>
              <option value="sqlite">SQLite</option>
            </select>
          </div>

          {/* Connection String */}
          <div className="field" style={{ margin: 0 }}>
            <label className="field-label">접속 정보</label>
            <input
              className="input mono"
              placeholder={
                value?.dbType === 'mysql' ? 'mysql://user:pass@host:3306/dbname' :
                value?.dbType === 'postgresql' ? 'postgresql://user:pass@host:5432/dbname' :
                value?.dbType === 'mssql' ? 'Server=host;Database=db;User Id=user;Password=pass;' :
                './data/results.sqlite'
              }
              value={value?.connectionString ?? ''}
              onChange={(e) => update({ connectionString: e.target.value })}
              disabled={disabled}
            />
            <div className="field-hint">환경변수 사용: $DB_PASSWORD 형태로 입력 가능</div>
          </div>

          {/* Table Name */}
          <div className="field" style={{ margin: 0 }}>
            <label className="field-label">테이블명</label>
            <input
              className="input"
              placeholder="scraping_results"
              value={value?.tableName ?? ''}
              onChange={(e) => update({ tableName: e.target.value })}
              disabled={disabled}
            />
          </div>

          {/* Options */}
          <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8125rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={value?.autoCreateTable ?? true}
                onChange={(e) => update({ autoCreateTable: e.target.checked })}
                disabled={disabled}
              />
              테이블 없으면 자동 생성
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8125rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={value?.validateSchema ?? true}
                onChange={(e) => update({ validateSchema: e.target.checked })}
                disabled={disabled}
              />
              스키마 검증
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8125rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={value?.addTimestamp ?? true}
                onChange={(e) => update({ addTimestamp: e.target.checked })}
                disabled={disabled}
              />
              created_at 자동 추가
            </label>
          </div>

          {/* Column Mapping (optional, advanced) */}
          <details style={{ fontSize: '0.8125rem' }}>
            <summary style={{ cursor: 'pointer', color: 'var(--text-muted)', fontWeight: 600 }}>
              컬럼 매핑 (고급)
            </summary>
            <div style={{ marginTop: '10px' }}>
              <div className="field-hint" style={{ marginBottom: '8px' }}>
                결과 필드명을 DB 컬럼명으로 변환합니다. 비워두면 필드명 그대로 사용.
              </div>
              <textarea
                className="textarea mono"
                placeholder='{"title": "article_title", "score": "article_score"}'
                value={value?.columnMapping ? JSON.stringify(value.columnMapping, null, 2) : ''}
                onChange={(e) => {
                  try {
                    const mapping = e.target.value.trim() ? JSON.parse(e.target.value) as Record<string, string> : undefined;
                    update({ columnMapping: mapping });
                  } catch { /* invalid JSON, ignore until valid */ }
                }}
                disabled={disabled}
                style={{ minHeight: '60px', fontSize: '0.75rem' }}
              />
            </div>
          </details>

          {/* Validate Button */}
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={async () => {
              try {
                const resp = await fetch('/api/data-destination/validate', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ destination: value }),
                });
                const result = await resp.json() as { errors?: string[]; tableExists?: boolean; existingColumns?: string[] };
                if (result.errors && result.errors.length > 0) {
                  alert('검증 오류:\n' + result.errors.join('\n'));
                } else if (result.tableExists) {
                  alert(`✅ 테이블 "${value?.tableName}" 존재\n컬럼: ${result.existingColumns?.join(', ')}`);
                } else {
                  alert(`ℹ️ 테이블 "${value?.tableName}" 없음 — 자동 생성됩니다`);
                }
              } catch (err) {
                alert('검증 실패: ' + (err instanceof Error ? err.message : String(err)));
              }
            }}
            disabled={disabled || !value?.connectionString || !value?.tableName}
          >
            연결 테스트
          </button>
        </div>
      )}
    </div>
  );
}
