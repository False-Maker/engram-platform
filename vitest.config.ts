import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "core/**/__tests__/**/*.test.ts",
      "adapters/**/__tests__/**/*.test.ts",
      "apps/**/__tests__/**/*.test.ts",
      "services/**/__tests__/**/*.test.ts"
    ],
    environment: "node",
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["core/*/src/**/*.ts"]
    }
  }
});
