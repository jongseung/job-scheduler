# 플러그인 개발 가이드

Job Scheduler V2는 **TypeScript**와 **Python** 두 가지 언어로 플러그인을 만들 수 있습니다.
플러그인을 `plugins/` 폴더에 넣고 서버를 재시작하면 자동으로 로드됩니다.

## 목차

1. [빠른 시작](#빠른-시작)
2. [TypeScript 플러그인](#typescript-플러그인)
3. [Python 플러그인](#python-플러그인)
4. [파라미터 스키마](#파라미터-스키마)
5. [워크플로우 데이터 전달](#워크플로우-데이터-전달)
6. [진행률과 로그](#진행률과-로그)
7. [에러 처리](#에러-처리)
8. [실전 예제](#실전-예제)

---

## 빠른 시작

### 1분 만에 플러그인 만들기

**Python** (가장 쉬움):
```bash
# 1. 템플릿 복사
cp -r plugins/_templates/python-plugin plugins/my-first-plugin

# 2. plugin.json에서 name 변경
# 3. main.py에 로직 작성
# 4. 서버 재시작
node packages/server/dist/index.js
```

**TypeScript**:
```bash
# 1. 템플릿 복사
cp -r plugins/_templates/ts-plugin plugins/my-ts-plugin

# 2. index.ts 수정 후 컴파일
cd plugins/my-ts-plugin
npx tsc index.ts --outDir . --esModuleInterop --skipLibCheck
# → index.js 생성됨

# 3. 서버 재시작
```

---

## TypeScript 플러그인

### 폴더 구조
```
plugins/my-plugin/
  index.js          ← 필수 (서버가 이 파일을 로드)
  index.ts          ← 선택 (소스 코드)
  package.json      ← 선택 (외부 패키지 사용 시)
```

### 최소 구현

```typescript
// index.ts
const plugin = {
  metadata() {
    return {
      name: 'my-plugin',
      version: '1.0.0',
      description: '설명',
      parameterSchema: {
        type: 'object',
        properties: {
          input: { type: 'string', title: '입력값' }
        },
        required: ['input']
      }
    };
  },

  async execute(params, context) {
    context.logger.info('시작!');
    context.reportProgress(50, '처리 중...');

    // 작업 로직
    const result = `처리됨: ${params.input}`;

    context.reportProgress(100, '완료');
    return {
      data: { result },
      metadata: { sizeBytes: result.length }
    };
  }
};

module.exports = plugin;
module.exports.default = plugin;
```

### PluginInterface 전체 스펙

```typescript
interface JobPlugin {
  // 필수: 플러그인 정보 (이름, 버전, 파라미터 스키마)
  metadata(): PluginMetadata;

  // 필수: 잡 실행 로직
  execute(params: Record<string, unknown>, context: PluginContext): Promise<PluginResult>;

  // 선택: 서버 시작 시 한 번 호출 (DB 커넥션 풀, 브라우저 초기화 등)
  initialize?(config: PluginConfig): Promise<void>;

  // 선택: 파라미터 검증 (execute 호출 전)
  validateParams?(params: Record<string, unknown>): ValidationResult;

  // 선택: 서버 종료 시 호출 (리소스 정리)
  cleanup?(): Promise<void>;
}
```

### PluginContext (실행 시 제공되는 도구들)

```typescript
interface PluginContext {
  logger: {
    info(msg: string, data?: object): void;
    warn(msg: string, data?: object): void;
    error(msg: string, data?: object): void;
    debug(msg: string, data?: object): void;
  };

  // 0~100 진행률 → 대시보드에 실시간 표시
  reportProgress(percent: number, message?: string): void;

  // 워크플로우에서 이전 단계의 결과 (없으면 null)
  input: PluginResult | null;

  // 잡 취소 시그널
  signal: AbortSignal;

  // 임시 파일 저장 경로
  tempDir: string;
}
```

### 외부 패키지 사용

```bash
cd plugins/my-plugin
npm init -y
npm install axios cheerio  # 필요한 패키지
```

```typescript
const axios = require('axios');
// ... 사용
```

---

## Python 플러그인

### 폴더 구조
```
plugins/my-python-plugin/
  plugin.json       ← 필수 (플러그인 설정)
  main.py           ← 필수 (실행 스크립트)
  requirements.txt  ← 선택 (의존 패키지)
```

### plugin.json

```json
{
  "name": "my-python-plugin",
  "version": "1.0.0",
  "description": "설명",
  "runtime": "python",
  "entrypoint": "main.py",
  "parameterSchema": {
    "type": "object",
    "properties": {
      "url": {
        "type": "string",
        "title": "URL"
      }
    },
    "required": ["url"]
  }
}
```

**주의**: `"runtime": "python"` 필수!

### 최소 구현

```python
# main.py
from job_scheduler.plugin import JobPlugin

plugin = JobPlugin()
params, input_data = plugin.read_input()

plugin.log_info("시작!")
plugin.report_progress(50, "처리 중...")

# 작업 로직
result = f"처리됨: {params.get('url')}"

plugin.emit_result(data={"result": result})
```

### 더 간단한 방법 (데코레이터)

```python
from job_scheduler.plugin import run_plugin

@run_plugin
def execute(params, input_data, plugin):
    plugin.log_info("시작!")
    plugin.report_progress(50)

    # dict를 반환하면 자동으로 emit_result
    return {"result": f"처리됨: {params.get('url')}"}
```

### Python SDK 함수

| 함수 | 설명 |
|------|------|
| `plugin.read_input()` | `(params, input_data)` 튜플 반환 |
| `plugin.report_progress(percent, msg)` | 진행률 보고 (0-100) |
| `plugin.log_info(msg)` | 로그 (info/warn/error/debug) |
| `plugin.emit_result(data=, file_path=)` | 결과 반환 (마지막에 한 번) |
| `plugin.emit_error(error, stack)` | 에러 보고 (잡 실패 처리) |

### 패키지 설치

```bash
# 서버 환경에 글로벌 설치
pip install requests pandas openpyxl

# 또는 가상환경 사용
python -m venv plugins/my-plugin/.venv
plugins/my-plugin/.venv/bin/pip install -r plugins/my-plugin/requirements.txt
```

---

## 파라미터 스키마

파라미터 스키마는 JSON Schema 형식이며, 대시보드에서 **자동으로 입력 폼을 생성**합니다.

### 지원하는 타입

| type | UI 요소 | 예시 |
|------|--------|------|
| `string` | 텍스트 입력 | URL, 쿼리, 파일 경로 |
| `number` | 숫자 입력 | 배치 크기, 타임아웃 |
| `boolean` | 체크박스 | 디버그 모드, 건너뛰기 |
| `string` + `enum` | 드롭다운 | DB 타입 선택 |
| `object` | JSON 입력 | HTTP 헤더, 매핑 |
| `array` | 리스트 입력 | 시트 목록 |

### 예시

```json
{
  "type": "object",
  "properties": {
    "db_type": {
      "type": "string",
      "title": "데이터베이스",
      "enum": ["mysql", "mssql", "impala"],
      "default": "mysql"
    },
    "connection_string": {
      "type": "string",
      "title": "접속 문자열",
      "description": "예: mysql://user:pass@host:3306/dbname"
    },
    "query": {
      "type": "string",
      "title": "SQL 쿼리"
    },
    "timeout": {
      "type": "number",
      "title": "타임아웃 (초)",
      "default": 30,
      "minimum": 1,
      "maximum": 300
    },
    "verbose": {
      "type": "boolean",
      "title": "상세 로그",
      "default": false
    }
  },
  "required": ["db_type", "connection_string", "query"]
}
```

---

## 워크플로우 데이터 전달

워크플로우에서 이전 단계의 출력이 다음 단계의 입력으로 전달됩니다.

### PluginResult 구조

```typescript
{
  data?: object,      // JSON 데이터 (1MB 이하)
  filePath?: string,  // 파일 경로 (1MB 초과 시)
  metadata: {
    rowCount?: number,
    sizeBytes: number,
    mimeType?: string
  }
}
```

### 예시: 스크래핑 → 엑셀 저장 워크플로우

**Step 1 (스크래핑)** 출력:
```json
{
  "data": {
    "rows": [
      {"title": "기사1", "score": "100점"},
      {"title": "기사2", "score": "200점"}
    ]
  }
}
```

**Step 2 (엑셀)** 에서 입력 받기:

TypeScript:
```typescript
async execute(params, context) {
  const rows = context.input?.data?.rows ?? [];
  // rows를 엑셀로 저장...
}
```

Python:
```python
params, input_data = plugin.read_input()
rows = input_data.get("data", {}).get("rows", []) if input_data else []
# rows를 엑셀로 저장...
```

### 대용량 데이터

1MB 이상의 데이터는 파일로 저장하고 `filePath`로 전달하세요:

```python
import json, tempfile, os

# 대용량 데이터를 파일로 저장
output_file = os.path.join(tempfile.gettempdir(), "large_data.json")
with open(output_file, "w") as f:
    json.dump(large_data, f)

plugin.emit_result(file_path=output_file, metadata={"sizeBytes": os.path.getsize(output_file)})
```

---

## 진행률과 로그

### 진행률
대시보드에 실시간 프로그레스 바로 표시됩니다.

```python
plugin.report_progress(0, "시작")
plugin.report_progress(30, "데이터 수집 중...")
plugin.report_progress(60, "가공 중...")
plugin.report_progress(90, "저장 중...")
plugin.report_progress(100, "완료!")
```

### 로그
대시보드의 실행 상세 페이지에서 확인 가능합니다.

```python
plugin.log_info("정상 메시지")
plugin.log_warn("경고: 느린 응답")
plugin.log_error("에러 발생!")
plugin.log_debug("디버그 정보")  # 개발 시에만
```

---

## 에러 처리

### Python

```python
try:
    result = do_work()
    plugin.emit_result(data=result)
except ConnectionError as e:
    plugin.emit_error(f"연결 실패: {e}")
except Exception as e:
    import traceback
    plugin.emit_error(str(e), traceback.format_exc())
```

### TypeScript

```typescript
async execute(params, context) {
  try {
    const result = await doWork();
    return { data: result, metadata: { sizeBytes: 0 } };
  } catch (err) {
    // throw하면 자동으로 잡 실패 처리됨
    throw new Error(`작업 실패: ${err.message}`);
  }
}
```

### 취소 처리

TypeScript:
```typescript
if (context.signal.aborted) {
  throw new Error('작업이 취소되었습니다');
}
```

---

## 실전 예제

### 1. 사내 API 호출 플러그인 (Python)

```python
# plugins/internal-api/main.py
from job_scheduler.plugin import run_plugin
import requests

@run_plugin
def execute(params, input_data, plugin):
    url = params["api_url"]
    method = params.get("method", "GET")
    headers = params.get("headers", {})
    body = params.get("body")

    plugin.report_progress(20, f"{method} {url}")

    resp = requests.request(method, url, headers=headers, json=body, timeout=60)
    resp.raise_for_status()

    data = resp.json()
    plugin.log_info(f"응답: {resp.status_code}, {len(resp.content)} bytes")

    return {"response": data, "status_code": resp.status_code}
```

### 2. CSV → DB 업로드 플러그인 (Python)

```python
# plugins/csv-uploader/main.py
from job_scheduler.plugin import JobPlugin
import csv

def main():
    plugin = JobPlugin()
    params, _ = plugin.read_input()

    csv_path = params["csv_path"]
    plugin.report_progress(10, f"파일 읽기: {csv_path}")

    with open(csv_path, "r", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        rows = list(reader)

    plugin.log_info(f"{len(rows)}행 읽음")
    plugin.report_progress(50, "데이터 변환 완료")

    # 다음 워크플로우 단계(db-writer)에 전달
    plugin.emit_result(
        data={"rows": rows},
        metadata={"rowCount": len(rows), "sizeBytes": 0}
    )

if __name__ == "__main__":
    main()
```

### 3. 스크린샷 캡처 플러그인 (TypeScript + Playwright)

```typescript
// plugins/screenshot/index.js
const { chromium } = require('playwright');

const plugin = {
  metadata() {
    return {
      name: 'screenshot',
      version: '1.0.0',
      description: '웹페이지 스크린샷',
      parameterSchema: {
        type: 'object',
        properties: {
          url: { type: 'string', title: 'URL' },
          output_path: { type: 'string', title: '저장 경로' },
        },
        required: ['url', 'output_path'],
      },
    };
  },

  async execute(params, context) {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      context.reportProgress(30, '페이지 로딩 중...');

      await page.goto(params.url, { waitUntil: 'networkidle' });
      context.reportProgress(70, '스크린샷 저장 중...');

      await page.screenshot({ path: params.output_path, fullPage: true });

      return {
        filePath: params.output_path,
        metadata: { sizeBytes: 0, mimeType: 'image/png' },
      };
    } finally {
      await browser.close();
    }
  },
};

module.exports = plugin;
module.exports.default = plugin;
```

### 4. 스케줄 설정 (매일 오전 9시 실행)

잡 생성 시 schedule 파라미터 추가:

```bash
curl -X POST http://localhost:3000/api/jobs \
  -H "Content-Type: application/json" \
  -d '{
    "name": "매일 스크래핑",
    "pluginName": "http-scraper",
    "parameters": { ... },
    "schedule": {
      "type": "cron",
      "cronExpression": "0 9 * * *",
      "timezone": "Asia/Seoul"
    }
  }'
```

크론 표현식 참고:
| 패턴 | 의미 |
|------|------|
| `0 9 * * *` | 매일 오전 9시 |
| `*/30 * * * *` | 30분마다 |
| `0 9 * * 1-5` | 평일 오전 9시 |
| `0 0 1 * *` | 매월 1일 자정 |

---

## 디버깅 팁

1. **서버 로그 확인**: 서버 콘솔에 플러그인 로드/실패 메시지가 출력됩니다
2. **Python 직접 실행**: `echo '{"params":{"url":"test"}}' | python plugins/my-plugin/main.py`
3. **대시보드 로그 뷰어**: 잡 상세 페이지에서 실행 로그 확인
4. **health 엔드포인트**: `curl http://localhost:3000/api/health`
