# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Job Scheduler V2 — a plugin-based job scheduling and workflow engine for Windows On-Premise deployment. Supports independent jobs and DAG workflow pipelines with a web dashboard for monitoring. Designed to run on Windows Server (production) but developed on macOS.

**Key constraint: Cross-platform compatibility is mandatory.** Use `path.join()` for all paths, IPC messages for process signaling (not SIGTERM), and avoid Unix-specific commands.

## Architecture

### Dual-Runtime Plugin System
- **TypeScript plugins**: Loaded via `require()`, run in Node.js worker pool (`child_process.fork()`)
- **Python plugins**: Defined by `plugin.json` manifest + entrypoint script, run via `child_process.spawn('python', ...)`, communicate over **stdout JSON line protocol**
- Both runtimes share the same `PluginResult` contract: `{ data?, filePath?, metadata: { sizeBytes } }`
- Data ≤1MB stored in SQLite; >1MB written to temp files

### Monorepo Structure (npm workspaces)
```
packages/
  core/          → Shared TypeScript types + plugin interface (PluginResult, JobPlugin, IPC messages)
  server/        → Fastify API + Socket.IO + scheduler + runner + workflow engine
  dashboard/     → React + Vite + TanStack Query + @xyflow/react (DAG editor)
  plugins/       → Built-in TS plugins (http-scraper, db-writer) + Python plugins (db-query, excel-writer)
  python-sdk/    → Python helper library for plugin authors (stdout JSON protocol)
```

### Server Modules (`packages/server/src/`)
- `db/` — SQLite (better-sqlite3, WAL mode) + LogBuffer (batched writes every 100ms/50 entries)
- `repositories/` — JobRepository, WorkflowRepository, ExecutionDataRepository
- `plugins/` — PluginRegistry (dual-runtime), PluginLoader (scans for TS index.js or Python plugin.json)
- `runner/` — WorkerPool (long-lived Node.js fork pool), PythonRunner (per-job spawn), JobQueue (FIFO with backpressure)
- `scheduler/` — PriorityQueue (min-heap) + SchedulerService (setTimeout, no polling)
- `workflow/` — DAG topological sort, WorkflowExecutor (layer-by-layer parallel execution)
- `api/routes/` — REST endpoints for jobs, workflows, executions, plugins, health
- `realtime/` — Socket.IO manager for live progress/status WebSocket events

### Python Plugin Protocol (stdout JSON lines)
```json
{"type":"progress","percent":50,"message":"Processing..."}
{"type":"log","level":"info","message":"Found 100 records"}
{"type":"result","data":{...},"filePath":null,"metadata":{"sizeBytes":1024}}
{"type":"error","error":"Connection failed","stack":"..."}
```

## Build & Dev Commands

```bash
# Install all dependencies
npm install

# Build everything (core first, then parallel)
npm run build

# Build individual packages
npm run build:core      # Must build first — other packages depend on it
npm run build:server
npm run build:plugins
npm run build:dashboard

# Dev mode (server + dashboard in parallel)
npm run dev

# Run tests
npm run test            # All packages
npm run test:core
npm run test:server
npm run test:plugins

# Lint & format
npm run lint
npm run lint:fix
npm run format

# Start production server
npm run build && cd packages/server && node dist/index.js
```

**Build order matters**: Always build `core` before `server` or `plugins` (they depend on `@job-scheduler/core`).

## Database

SQLite via `better-sqlite3` with WAL mode. Schema lives in `packages/server/migrations/001-initial.sql`.

Tables: `jobs`, `workflows`, `workflow_steps`, `job_executions`, `workflow_executions`, `execution_logs`, `execution_data`, `_migrations`.

Log writes are batched via `LogBuffer` to avoid blocking the event loop — never write logs synchronously under concurrent load.

## Configuration

Server reads `config.json` from cwd (or `CONFIG_PATH` env var). See `config.example.json` for all options. All values have sensible defaults — config file is optional.

Key settings: `workerPoolSize` (default 10), `jobQueueMaxDepth` (100), `dataDir` ("./data"), `logRetentionDays` (30).

## Windows Deployment Notes

- Install as Windows Service via `node-windows` (see `packages/server/src/service/`)
- `better-sqlite3` requires Visual Studio Build Tools for native compilation
- Set `PLAYWRIGHT_BROWSERS_PATH` explicitly for service account environments
- Python 3.9+ must be on PATH for Python plugins
- Graceful shutdown uses IPC `{type:'shutdown'}` messages, NOT process signals
- Enable `LongPathsEnabled` in Windows registry for deep node_modules paths

## Key Design Decisions

1. **SQLite over PostgreSQL** — zero-config On-Premise deployment; WAL mode + batched writes handle 10-50 concurrent jobs. Repository interface is DB-agnostic for future swap.
2. **child_process.fork() over worker_threads** — process isolation needed for native modules (Playwright, mssql). Long-lived pool with recycling (100 jobs or 512MB RSS).
3. **Python for DB Query + Excel** — `impyla` (Impala), `pymssql`, `openpyxl` are far more mature than Node.js equivalents. TypeScript for scraping + DB writes where Node.js ecosystem is strong.
4. **Min-heap scheduler over polling** — zero CPU between scheduled times; sub-second accuracy via setTimeout to next event.
5. **No authentication** — internal network tool behind company firewall.
