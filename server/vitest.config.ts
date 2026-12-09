import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // Test cần MySQL thật chạy riêng bằng npm run test:db.
    exclude: [...configDefaults.exclude, "test/db/**"],
  },
});
