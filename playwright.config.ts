import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/browser',
  testMatch: '*.spec.ts',
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1, // several hidden windows at once can stop drawing, which stalls clicks
  reporter: 'list',
  // Set BROWSER_CHANNEL=msedge or chrome to use an installed browser instead of Playwright's own.
  use: { baseURL: 'http://127.0.0.1:3300', channel: process.env.BROWSER_CHANNEL || undefined, trace: 'off' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: devices['Pixel 7'] },
  ],
  webServer: { command: 'npx tsx tests/browser/server.ts', url: 'http://127.0.0.1:3300/api/health', timeout: 60_000 },
});
