import { defineConfig, devices } from '@playwright/test';

// PORT and NO_BUILD let parts of the suite run side by side against one finished build.
const PORT = Number(process.env.PORT ?? 4173);
export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}/` },
  webServer: {
    command: process.env.NO_BUILD ? 'node scripts/serve.mjs' : 'npm run build && node scripts/serve.mjs',
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 500, height: 800 } } },
    { name: 'webkit-iphone', use: { ...devices['iPhone 14'] } },
  ],
});
