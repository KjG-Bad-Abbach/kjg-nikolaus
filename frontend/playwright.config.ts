import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { projectDevices } from './playwright.projects.mjs';

const baseURL = process.env.PLAYWRIGHT_BASE_URL?.trim() || 'http://127.0.0.1:4173';
const runDir = process.env.PLAYWRIGHT_RUN_DIR;
const reportDir = runDir ? join(runDir, 'playwright-report') : 'playwright-report';
const isCI = !!process.env.CI;
const headed = !!process.env.PLAYWRIGHT_HEADED;
const assignmentHttp = '**/assignment-http.test.ts';

export default defineConfig({
  timeout: 60_000,
  expect: {
    timeout: 5_000,
  },
  snapshotDir: './e2e/__screenshots__',
  snapshotPathTemplate: '{snapshotDir}/{arg}-{projectName}{ext}',
  // Baseline updates require an explicit --update-snapshots command after visual review.
  updateSnapshots: 'none',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  // Serialize native validation popovers within each browser process.
  workers: 1,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: reportDir }],
    ['junit', { outputFile: join(reportDir, 'junit/results.xml') }],
  ],
  use: {
    baseURL,
    headless: headed ? false : true,
    trace: isCI ? 'retain-on-failure' : 'on-first-retry',
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
    viewport: { width: 1440, height: 900 },
  },
  outputDir: runDir ? join(runDir, 'test-results') : 'test-results',
  projects: Object.entries(projectDevices).map(([name, device]) =>
    device === null
      ? { name, testMatch: assignmentHttp }
      : { name, testIgnore: assignmentHttp, use: { ...devices[device], baseURL } },
  ),
  webServer: runDir
    ? undefined
    : {
        command:
          'node --experimental-strip-types --test e2e/fixtures/adminHttpBackend.check.ts && node --experimental-strip-types e2e/fixtures/adminServer.ts',
        url: baseURL,
        env: {
          PLAYWRIGHT_BASE_URL: baseURL,
          PUBLIC_EXTERNAL_API_BASE_URL: baseURL,
          PUBLIC_EXTERNAL_API_TOKEN: '',
        },
        reuseExistingServer: false,
        gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
        timeout: 60_000,
      },
  testDir: 'e2e',
});
