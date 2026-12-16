import { defineConfig } from 'vitest/config';
import baseConfig from './vite.config';
import { playwright } from '@vitest/browser-playwright';

export default defineConfig({
  ...baseConfig,
  test: {
    ...baseConfig.test,
    coverage: {
      ...baseConfig.test?.coverage,
      include: [
        'src/lib/config/index.ts',
        'src/lib/server/adminAuth.ts',
        'src/routes/admin/+layout.server.ts',
        'src/routes/admin/+layout.svelte',
        'src/routes/admin/login/+page.server.ts',
        'src/routes/admin/login/+page.svelte',
        'src/routes/admin/logout/+server.ts',
      ],
      exclude: ['**/*.spec.ts', '**/*.d.ts'],
      reportsDirectory: './node_modules/.cache/admin-auth-coverage',
      thresholds: {
        ...baseConfig.test?.coverage?.thresholds,
        branches: 90,
      },
    },
    projects: [
      {
        extends: './vitest.admin-auth.config.ts',
        test: {
          name: 'client',
          browser: {
            enabled: true,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
          },
          include: ['src/routes/admin/**/*.svelte.spec.ts'],
          setupFiles: ['./vitest-setup-client.ts'],
        },
      },
      {
        extends: './vitest.admin-auth.config.ts',
        test: {
          name: 'server',
          environment: 'node',
          include: ['src/lib/server/adminAuth.spec.ts'],
        },
      },
    ],
  },
});
