# Job Scheduler V2

A plugin-based job scheduling and workflow engine with web dashboard.

## Features

- Job scheduling (cron, one-time, manual trigger)
- Workflow pipelines (DAG-based, parallel step execution)
- Dual-runtime plugins (TypeScript in Node.js worker pool, Python via child_process)
- Real-time monitoring via WebSocket / Socket.IO
- Plugin management UI (register, delete, reload)
- Execution history with log streaming and retention policies

## Quick Start

```bash
# Install dependencies
npm install

# Build all packages
npm run build

# Start the server (serves dashboard at http://localhost:3000)
npm start
```

For development with hot reload:

```bash
npm run dev
```

## Architecture

Monorepo with npm workspaces:

| Package | Description |
|---------|-------------|
| `packages/core` | Shared types, config schema, utilities |
| `packages/server` | Node.js + Fastify API server + SQLite |
| `packages/dashboard` | React + Vite + TanStack Query frontend |
| `packages/plugins` | Built-in TypeScript plugins |
| `plugins/python/` | Built-in Python plugins |

- **Backend**: Node.js 20+, Fastify, better-sqlite3, Socket.IO
- **Frontend**: React 18, Vite, TanStack Query, React Router
- **Plugins**: TypeScript (Node.js worker threads pool) or Python (child_process)
- **Persistence**: SQLite for jobs, executions, logs; filesystem for execution data

## Configuration

Copy `config.example.json` to `config.json` and adjust as needed:

```json
{
  "port": 3000,
  "host": "0.0.0.0",
  "workerPoolSize": 10,
  "workerRecycleAfter": 100,
  "workerMemoryLimitMB": 512,
  "jobQueueMaxDepth": 100,
  "dataDir": "./data",
  "logRetentionDays": 30,
  "dataRetentionDays": 7,
  "apiKey": "",
  "scheduler": {
    "missedJobDetection": true
  }
}
```

Set `CONFIG_PATH` env var to use a config file at a custom location. Set `apiKey` to a non-empty string to require `X-API-Key` header on all API requests.

## API Reference

### Health
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/health` | Server health, DB status, worker pool stats |

### Jobs
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/jobs` | List all jobs |
| POST | `/api/jobs` | Create a job |
| GET | `/api/jobs/:id` | Get job details |
| PUT | `/api/jobs/:id` | Replace a job |
| PATCH | `/api/jobs/:id` | Update job fields |
| DELETE | `/api/jobs/:id` | Delete a job |
| POST | `/api/jobs/:id/run` | Trigger job manually |
| POST | `/api/jobs/:id/cancel` | Cancel a running job |
| GET | `/api/jobs/:id/executions` | Execution history for a job |
| GET | `/api/jobs/:id/stats` | Execution statistics |

### Workflows
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/workflows` | List all workflows |
| POST | `/api/workflows` | Create a workflow |
| GET | `/api/workflows/:id` | Get workflow details |
| PUT | `/api/workflows/:id` | Replace a workflow |
| DELETE | `/api/workflows/:id` | Delete a workflow |
| POST | `/api/workflows/:id/run` | Trigger workflow manually |
| GET | `/api/workflows/:id/executions` | Execution history for a workflow |

### Executions
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/executions` | List all executions (paginated) |
| GET | `/api/executions/:id` | Get execution details and logs |

### Plugins
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/plugins` | List registered plugins |
| POST | `/api/plugins` | Upload and register a plugin |
| GET | `/api/plugins/:name` | Get plugin details |
| DELETE | `/api/plugins/:name` | Unregister and remove a plugin |
| POST | `/api/plugins/reload` | Reload all plugins from disk |

## Plugin Development

See [docs/plugin-development-guide.md](docs/plugin-development-guide.md) for full documentation covering:

- TypeScript plugin structure and worker thread API
- Python plugin structure and IPC protocol
- Parameter schema definition (JSON Schema)
- Progress reporting and log emission
- Error handling and cancellation support

## Deployment

### Windows Service

Install [node-windows](https://github.com/coreybutler/node-windows) globally, then use the provided service wrapper:

```bash
npm install -g node-windows
node scripts/install-service.js   # register as Windows Service
node scripts/uninstall-service.js # remove the service
```

The service runs `node packages/server/dist/index.js` and restarts automatically on failure.

### Manual / Linux

```bash
# Build once
npm run build

# Run directly
node packages/server/dist/index.js

# Or with a process manager
pm2 start packages/server/dist/index.js --name job-scheduler
```
