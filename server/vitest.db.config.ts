import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

// Cấu hình riêng cho test trên MySQL thật. Không nạp server/.env của ứng dụng.
// Biến đã có sẵn trong môi trường được ưu tiên hơn server/.env.test.
const envFile = fileURLToPath(new URL(".env.test", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/db/**/*.test.ts"],
    // Các file dùng chung một database nên chạy lần lượt để tránh chờ khóa.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
