/**
 * Dev launcher: starts server first, waits for it to be ready,
 * then starts the dashboard dev server. No proxy errors.
 * Works on macOS and Windows.
 */
const { spawn } = require('child_process');
const http = require('http');

const SERVER_PORT = 3000;
const MAX_WAIT_MS = 30000;

function log(msg) {
  console.log(`[dev] ${msg}`);
}

function waitForServer() {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      if (Date.now() - start > MAX_WAIT_MS) {
        reject(new Error(`Server did not start within ${MAX_WAIT_MS / 1000}s`));
        return;
      }
      http
        .get(`http://localhost:${SERVER_PORT}/api/health`, (res) => {
          if (res.statusCode === 200) resolve();
          else setTimeout(check, 500);
        })
        .on('error', () => setTimeout(check, 500));
    };
    setTimeout(check, 1000);
  });
}

function spawnChild(command, args, label) {
  const child = spawn(command, args, {
    stdio: 'inherit',
    shell: true,
    env: { ...process.env },
  });
  child.on('error', (err) => log(`${label} error: ${err.message}`));
  child.on('exit', (code) => {
    if (code !== null && code !== 0) log(`${label} exited with code ${code}`);
  });
  return child;
}

async function main() {
  // 1. Start server
  log('Starting server...');
  const server = spawnChild('npm', ['-w', '@job-scheduler/server', 'run', 'dev'], 'server');

  // 2. Wait for server to be ready
  try {
    await waitForServer();
    log(`Server ready on port ${SERVER_PORT}`);
  } catch (err) {
    log(`Warning: ${err.message} — starting dashboard anyway`);
  }

  // 3. Start dashboard
  log('Starting dashboard...');
  const dashboard = spawnChild('npm', ['-w', '@job-scheduler/dashboard', 'run', 'dev'], 'dashboard');

  // 4. Handle shutdown
  const shutdown = () => {
    log('Shutting down...');
    dashboard.kill();
    server.kill();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
