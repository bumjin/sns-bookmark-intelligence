import path from 'node:path';
import { defineConfig } from '@playwright/test';
import { e2eDatabaseUrl } from './global-setup';

try {
  process.loadEnvFile(path.join(__dirname, '..', '.env'));
} catch {
  /* .env optional */
}

const API_PORT = 4100;
const WEB_PORT = 3100;

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.ts',
  timeout: 90_000,
  expect: { timeout: 30_000 },
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${WEB_PORT}`, trace: 'retain-on-failure' },
  webServer: [
    {
      command: 'pnpm --filter @sbi/api start',
      // not /health: webServers start before globalSetup creates the e2e database
      url: `http://localhost:${API_PORT}/api/auth/config`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        DATABASE_URL: e2eDatabaseUrl(),
        API_PORT: String(API_PORT),
        ALLOW_SIGNUP: 'true',
        AUTH_RATE_LIMIT_MAX: '1000',
      },
    },
    {
      // Production build: rewrites are resolved at build time, and dev-mode recompiles reload pages mid-test.
      command: `pnpm --filter @sbi/web build && pnpm --filter @sbi/web exec next start -p ${WEB_PORT}`,
      url: `http://localhost:${WEB_PORT}/login`,
      reuseExistingServer: false,
      timeout: 240_000,
      env: { API_INTERNAL_URL: `http://localhost:${API_PORT}`, NODE_ENV: 'production' },
    },
  ],
});
