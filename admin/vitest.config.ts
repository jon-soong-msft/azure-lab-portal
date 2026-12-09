import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  test: {
    // jsdom workers are CPU-heavy; leave headroom so busy dev machines don't starve UI tests into timeouts.
    maxWorkers: '50%',
    projects: [
      {
        test: {
          name: 'server',
          include: ['server/test/**/*.test.ts'],
          environment: 'node',
          testTimeout: 20000,
        },
      },
      {
        plugins: [react()],
        test: {
          name: 'web',
          include: ['web/src/**/*.test.{ts,tsx}'],
          environment: 'jsdom',
          setupFiles: ['web/src/test/setup.ts'],
          // The first render of Fluent UI components is slow while both projects load in parallel.
          testTimeout: 20000,
        },
      },
    ],
  },
});
