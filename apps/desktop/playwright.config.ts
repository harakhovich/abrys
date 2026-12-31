import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 1421);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('E2E_PORT must be an integer between 1 and 65535');
}
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  use: {
    baseURL,
    viewport: { width: 1280, height: 820 },
    ...devices['Desktop Chrome'],
  },
  webServer: {
    command: `bun run dev --port ${port}`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 60_000,
    env: { VITE_MOCK: '1', VITE_KNOWLEDGE_MAP_FIXTURE: '1' },
  },
});
