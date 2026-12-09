import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

// Frontend luôn gọi API cùng origin qua đường dẫn tương đối /api/v1. Ở máy dev, Vite chuyển tiếp /api tới backend.
// API_PROXY_TARGET chỉ là cấu hình proxy dev (không bundle vào client). Mặc định là cổng mặc định của server.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const target = env.API_PROXY_TARGET || "http://127.0.0.1:3000";
  const proxy = { "/api": { target, changeOrigin: false } };

  return {
    plugins: [react(), tailwindcss()],
    server: { proxy },
    preview: { proxy },
    test: {
      environment: "jsdom",
      setupFiles: ["./src/test/setup.ts"],
      css: false,
      restoreMocks: true,
    },
  };
});
