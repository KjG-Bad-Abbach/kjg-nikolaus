import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';
import { sveltekit } from '@sveltejs/kit/vite';
import { playwright } from '@vitest/browser-playwright';
import { fileURLToPath } from 'node:url';

export const logicCoverageInclude = [
  'src/**/*.{js,ts}',
  fileURLToPath(new URL('../shared/booking-completion/*.js', import.meta.url)),
];

const changedFileThresholds = {
  lines: 90,
  statements: 90,
  functions: 85,
  branches: 88,
};

export default defineConfig({
  build: { license: { fileName: 'BUNDLED-LICENSES.md' } },
  plugins: [tailwindcss(), sveltekit()],
  test: {
    expect: { requireAssertions: true },
    coverage: {
      provider: 'v8',
      enabled: true,
      reporter: ['text', 'text-summary', 'html', 'lcov', 'json'],
      reportsDirectory: './coverage',
      include: ['src/**/*.svelte', ...logicCoverageInclude],
      allowExternal: true,
      exclude: [
        '**/*.spec.{js,ts}',
        '**/*.test.{js,ts}',
        '**/*.stories.{js,ts,svelte}',
        '**/stories/**',
        '**/*.d.ts',
        '**/types/**',
        '**/__mocks__/**',
        '**/node_modules/**',
        'src/lib/index.ts', // Empty placeholder file
        'src/lib/stores/index.ts', // Re-export file
        'src/routes/*.{js,ts,svelte}', // Public route files tested via E2E
        'src/routes/!(admin)/**',
      ],
      thresholds: {
        lines: 90,
        functions: 85, // Lowered from 90 due to V8 coverage limitation with inline callbacks in bookingInit.ts
        branches: 88,
        statements: 90,
        perFile: true,
        '../shared/booking-completion/*.js': changedFileThresholds,
        'src/routes/admin/**': changedFileThresholds,
        'src/lib/{components/admin,server}/**': changedFileThresholds,
        'src/lib/{config/index,api/client}.ts': changedFileThresholds,
        'src/lib/stores/{derivedBookingStores,derivedStores,emailSelectionStore}.svelte.ts':
          changedFileThresholds,
        'src/lib/utils/{adminDeadlineClock.svelte,autoSave.svelte,beforeUnloadWarning.svelte,bookingApi,bookingInventory,bookingName,confirmationWarning.svelte,isolateEmailHtml,pagination,richText,stepNavigation,string}.ts':
          changedFileThresholds,
      },
    },
    projects: [
      {
        extends: './vite.config.ts',
        test: {
          name: 'client',
          browser: {
            enabled: true,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
          },
          include: ['src/**/*.svelte.{test,spec}.{js,ts}'],
          exclude: ['src/lib/server/**'],
          setupFiles: ['./vitest-setup-client.ts'],
        },
      },
      {
        extends: './vite.config.ts',
        test: {
          name: 'server',
          environment: 'node',
          include: ['src/**/*.{test,spec}.{js,ts}'],
          exclude: ['src/**/*.svelte.{test,spec}.{js,ts}'],
        },
      },
    ],
  },
});
