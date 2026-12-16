import { defineConfig } from 'vitest/config';
import baseConfig, { logicCoverageInclude } from './vite.config';

export default defineConfig({
  ...baseConfig,
  test: {
    ...baseConfig.test,
    projects: baseConfig.test.projects.filter((project) => project.test.name === 'server'),
    reporters: ['default', ['blob', { outputFile: './node_modules/.cache/unit-blobs/node.json' }]],
    coverage: {
      ...baseConfig.test.coverage,
      // Match JS/TS explicitly: a *.svelte exclusion also matches rune modules in Vitest.
      include: logicCoverageInclude,
      // Public reactive state is browser-owned; unexecuted SSR maps duplicate initializers.
      exclude: [
        ...baseConfig.test.coverage.exclude,
        'src/lib/stores/{derivedStores,optionsStore}.svelte.ts',
        // The browser instruments the worker; Node's unexecuted map adds uncovered branches.
        'src/routes/admin/history/comparison.worker.ts',
      ],
      reportsDirectory: './node_modules/.cache/unit-coverage/node',
      reporter: [],
      thresholds: undefined,
    },
  },
});
