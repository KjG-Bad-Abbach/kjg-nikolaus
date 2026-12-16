import { defineConfig } from 'vitest/config';
import baseConfig from './vite.config';

export default defineConfig({
  ...baseConfig,
  test: {
    ...baseConfig.test,
    projects: baseConfig.test.projects.filter((project) => project.test.name === 'client'),
    reporters: [
      'default',
      ['blob', { outputFile: './node_modules/.cache/unit-blobs/browser.json' }],
    ],
    coverage: {
      ...baseConfig.test.coverage,
      exclude: [
        ...baseConfig.test.coverage.exclude,
        'src/lib/server/**',
        'src/**/*.server.{js,ts}',
        'src/routes/**/+server.{js,ts}',
      ],
      reportsDirectory: './node_modules/.cache/unit-coverage/browser',
      reporter: [],
      thresholds: undefined,
    },
  },
});
