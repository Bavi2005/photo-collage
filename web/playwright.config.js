import { defineConfig } from '@playwright/test';
// Needs a throwaway database: DATABASE_URL=postgres://.../something_dev npm run test:browser
export default defineConfig({
  testDir: 'e2e', workers: 2, fullyParallel: true, timeout: 45e3, reporter: 'line',
  use: { baseURL: 'http://127.0.0.1:3798', acceptDownloads: true, screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1366, height: 768 } } },
    { name: 'phone', use: { viewport: { width: 375, height: 700 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
  ],
  webServer: {
    command: 'node ../server/index.js', url: 'http://127.0.0.1:3798/api/health', timeout: 20e3,
    env: { PORT: '3798', HOST: '127.0.0.1', DATA_DIR: './test-results/data', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'browser-test-pw' },
  },
});
