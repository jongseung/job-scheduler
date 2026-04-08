/**
 * Kill processes occupying ports 3000 and 5173 before dev start.
 * Works on both macOS/Linux and Windows.
 */
const { execSync } = require('child_process');

const PORTS = [3000, 5173];

function killPort(port) {
  try {
    if (process.platform === 'win32') {
      // Windows: find PID by port, then taskkill
      const output = execSync(`netstat -ano | findstr :${port} | findstr LISTENING`, {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const pids = new Set();
      for (const line of output.trim().split('\n')) {
        const pid = line.trim().split(/\s+/).pop();
        if (pid && pid !== '0') pids.add(pid);
      }
      for (const pid of pids) {
        try {
          execSync(`taskkill /PID ${pid} /F`, { stdio: 'ignore' });
          console.log(`  Killed PID ${pid} on port ${port}`);
        } catch { /* already dead */ }
      }
    } else {
      // macOS / Linux
      const output = execSync(`lsof -ti:${port}`, {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const pids = output.trim().split('\n').filter(Boolean);
      for (const pid of pids) {
        try {
          execSync(`kill -9 ${pid}`, { stdio: 'ignore' });
          console.log(`  Killed PID ${pid} on port ${port}`);
        } catch { /* already dead */ }
      }
    }
  } catch {
    // No process on this port — that's fine
  }
}

console.log('Cleaning up ports...');
for (const port of PORTS) {
  killPort(port);
}
console.log('Ports ready.');
