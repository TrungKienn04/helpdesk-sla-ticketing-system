// Khởi động API dev (tsx watch) với DATABASE_URL trỏ helpdesk_demo. Chạy bằng `npm run dev:demo`.
// Không seed, không migration, không ghi .env, không in URL hay mật khẩu.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { buildDemoEnv, DemoGuardError } from "./dev-demo-guard.js";

const serverDir = fileURLToPath(new URL("..", import.meta.url));
const envFile = fileURLToPath(new URL("../.env", import.meta.url));
const tsxCli = fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url));

if (existsSync(envFile)) process.loadEnvFile(envFile); // Không ghi đè biến đã có trong môi trường.

let run;
try {
  run = buildDemoEnv(process.env);
} catch (error) {
  console.error(`[dev:demo] ${error instanceof DemoGuardError ? error.message : "Không kiểm tra được cấu hình."}`);
  process.exit(2);
}
if (!existsSync(tsxCli)) {
  console.error("[dev:demo] Thiếu tsx trong node_modules. Chạy npm ci --ignore-scripts.");
  process.exit(2);
}

console.error(`[dev:demo] Database đích: ${run.label}`);
// Không dùng shell. --env-file-if-exists không ghi đè DATABASE_URL đã đặt ở trên.
const child = spawn(process.execPath, [tsxCli, "watch", "--env-file-if-exists=.env", "src/main.ts"], {
  cwd: serverDir,
  stdio: "inherit",
  env: run.env,
});
child.on("error", () => {
  console.error("[dev:demo] Không khởi động được API.");
  process.exit(1);
});
child.on("exit", (code) => process.exit(code ?? 1));
