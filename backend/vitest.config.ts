import path from "node:path";
import { createRequire } from "node:module";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["tests/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov"],
      reportsDirectory: "coverage",
      include: [
        "src/index.ts",
        "src/utils/**/*.ts",
        "src/api/booking-confirmation/controllers/booking-confirmation.ts",
        "src/api/booking-confirmation/services/assignment.ts",
        "src/api/booking-confirmation/services/booking-confirmation.ts",
        "src/api/booking-confirmation/routes/01-custom-routes.ts",
        "src/api/team/controllers/team.ts",
        "src/api/team/services/team.ts",
      ], // ToDo: include other files like services, controllers, etc.
      thresholds: {
        statements: 95,
        branches: 90,
        lines: 95,
        functions: 95,
        perFile: true,
      },
    },
  },
  resolve: {
    alias: {
      // Match the backend's CommonJS runtime instead of Strapi's incompatible ESM lodash imports.
      "@strapi/strapi": createRequire(__filename).resolve("@strapi/strapi"),
      "@": path.resolve(__dirname, "src"),
    },
  },
});
