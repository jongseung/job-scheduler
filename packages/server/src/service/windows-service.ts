/**
 * Windows Service integration via node-windows.
 *
 * Usage:
 *   node windows-service.js install    — Install as Windows Service
 *   node windows-service.js uninstall  — Remove Windows Service
 *
 * The service runs the server entry point (dist/index.js) as a
 * persistent background process that survives user logout.
 */
import path from 'path';

// node-windows is an optional dependency — only needed on Windows deployment
async function main(): Promise<void> {
  const action = process.argv[2];

  if (!action || !['install', 'uninstall'].includes(action)) {
    console.log('Usage: node windows-service.js [install|uninstall]');
    process.exit(1);
  }

  let Service: typeof import('node-windows').Service;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const nodeWindows = require('node-windows');
    Service = nodeWindows.Service;
  } catch {
    console.error('node-windows is not installed. Run: npm install node-windows');
    process.exit(1);
  }

  const svc = new Service({
    name: 'Job Scheduler V2',
    description: 'Job Scheduler & Workflow Service',
    script: path.join(__dirname, '..', 'index.js'),
    nodeOptions: ['--max-old-space-size=2048'],
    env: [
      { name: 'NODE_ENV', value: 'production' },
      { name: 'CONFIG_PATH', value: path.join(process.cwd(), 'config.json') },
    ],
  });

  if (action === 'install') {
    svc.on('install', () => {
      console.log('Service installed successfully. Starting...');
      svc.start();
    });
    svc.on('alreadyinstalled', () => {
      console.log('Service is already installed.');
    });
    svc.on('start', () => {
      console.log('Service started.');
    });
    svc.install();
  } else {
    svc.on('uninstall', () => {
      console.log('Service uninstalled.');
    });
    svc.uninstall();
  }
}

main().catch(console.error);
