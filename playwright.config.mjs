import { defineConfig } from '@playwright/test';
export default defineConfig({
 testDir: './tests/browser', workers: 1,
 use: { baseURL: 'http://localhost:3101', channel: 'msedge', headless: true,
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } },
 webServer: { command: 'node node_modules/next/dist/bin/next start --port 3101', url: 'http://localhost:3101', reuseExistingServer: false, gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 } },
});
