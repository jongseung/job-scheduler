import { chromium } from 'playwright';
const BASE = 'http://localhost:3000';

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  // Log API calls
  page.on('response', (res) => {
    if (res.url().includes('/api/')) {
      res.text().then(body => {
        const short = body.length > 200 ? body.slice(0, 200) + '...' : body;
        console.log(`[API] ${res.status()} ${res.request().method()} ${res.url().replace(BASE, '')} → ${short}`);
      }).catch(() => {});
    }
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log(`[CONSOLE ERROR] ${msg.text()}`);
  });

  // 1. Create job via API (skip form issues)
  console.log('=== Creating job via API ===');
  const resp = await page.request.post(`${BASE}/api/jobs`, {
    data: {
      name: 'E2E Run Test',
      pluginName: 'http-scraper',
      parameters: { url: 'https://example.com', selectors: { title: 'h1' } },
      enabled: true,
      errorPolicy: { retryCount: 0, retryDelayMs: 0, onFailure: 'stop_workflow' },
    },
  });
  const job = await resp.json();
  console.log(`Job created: ${job.id}`);

  // 2. Navigate to jobs page
  console.log('\n=== Navigate to Jobs ===');
  await page.goto(`${BASE}/jobs`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  await page.screenshot({ path: '/tmp/e2e-run-01-jobs.png' });

  // 3. Find the Run button
  console.log('\n=== Looking for Run button ===');
  const buttons = await page.getByRole('button').all();
  for (const btn of buttons) {
    const text = await btn.textContent();
    console.log(`  Button: "${text}"`);
  }

  const runBtn = page.getByRole('button', { name: 'Run' }).first();
  const runVisible = await runBtn.isVisible({ timeout: 2000 }).catch(() => false);
  console.log(`Run button visible: ${runVisible}`);

  if (!runVisible) {
    // Try finding by text content
    const runByText = page.locator('button:has-text("Run")').first();
    const vis2 = await runByText.isVisible({ timeout: 1000 }).catch(() => false);
    console.log(`Run by text visible: ${vis2}`);
    if (vis2) {
      await runByText.click();
    } else {
      console.log('Cannot find Run button. Page HTML:');
      const html = await page.locator('table').innerHTML().catch(() => 'no table');
      console.log(html.slice(0, 500));
      await browser.close();
      return;
    }
  } else {
    await runBtn.click();
  }

  console.log('Run clicked!');
  await page.screenshot({ path: '/tmp/e2e-run-02-clicked.png' });

  // 4. Wait and poll for status updates
  console.log('\n=== Watching for status changes ===');
  for (let i = 1; i <= 10; i++) {
    await page.waitForTimeout(2000);
    await page.screenshot({ path: `/tmp/e2e-run-03-t${i*2}s.png` });

    // Check page content for status indicators
    const pageText = await page.locator('body').textContent();
    const hasRunning = pageText.includes('Running');
    const hasStarted = pageText.includes('started');
    const hasCompleted = pageText.includes('completed');
    const hasFailed = pageText.includes('failed');

    console.log(`  t+${i*2}s: Running=${hasRunning} Started=${hasStarted} Completed=${hasCompleted} Failed=${hasFailed}`);

    // Check Run button text
    const btnText = await page.locator('button:has-text("Run"), button:has-text("Starting"), button:has-text("Running")').first().textContent().catch(() => 'N/A');
    console.log(`  Button: "${btnText}"`);

    if (hasCompleted || hasFailed) {
      console.log('  → Terminal state!');
      break;
    }
  }

  await page.screenshot({ path: '/tmp/e2e-run-final.png' });
  await browser.close();
  console.log('\nDone!');
}

main().catch(console.error);
