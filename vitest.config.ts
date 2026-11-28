import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

const pkg = (name: string) => resolve(__dirname, "packages", name, "src");

export default defineConfig({
  resolve: {
    alias: {
      "@backendos/shared": pkg("shared"),
      "@backendos/types": pkg("types"),
      "@backendos/config": pkg("config"),
      "@backendos/database": pkg("database"),
      "@backendos/observability": pkg("observability"),
      "@backendos/providers": pkg("providers"),
    },
  },
  test: {
    environment: "node",
    globals: false,
    include: ["tests/**/*.test.ts", "packages/**/*.test.ts", "apps/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**"],
    setupFiles: ["tests/setup.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov", "html"],
      include: ["packages/*/src/**/*.ts", "apps/*/src/**/*.ts"],
      exclude: [
        "**/*.test.ts",
        "**/index.ts",
        "apps/*/src/server.ts",
        "packages/database/src/generated/**",
      ],
      thresholds: {
        lines: 55,
        functions: 55,
        branches: 50,
        statements: 55,
      },
    },
  },
});
