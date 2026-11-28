import { defineConfig } from 'vitest/config';

try {
  process.loadEnvFile(new URL('../../.env', import.meta.url));
} catch {
  /* .env optional in CI */
}

export default defineConfig({
  test: {
    environment: 'node',
    // integration tests share one database; run files serially
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 30000,
    globalSetup: ['./test/global-setup.ts'],
  },
});
