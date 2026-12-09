import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { defineConfig } from "prisma/config";

const envFile = fileURLToPath(new URL(".env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const TARGET_DATABASES: ReadonlySet<string> = new Set(["helpdesk_dev", "helpdesk_test", "helpdesk_demo"]);

// Đổi riêng tên database trong URL migrator của MySQL local. Thông báo lỗi không chứa URL.
function withTargetDatabase(url: string | undefined, database: string): string {
  if (!TARGET_DATABASES.has(database)) {
    throw new Error("MIGRATE_TARGET_DATABASE chỉ nhận helpdesk_dev, helpdesk_test hoặc helpdesk_demo.");
  }
  if (!url) throw new Error("MIGRATE_TARGET_DATABASE cần có MIGRATE_DATABASE_URL.");
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    // Bỏ lỗi gốc vì nó có thể chứa nguyên chuỗi kết nối.
    throw new Error("MIGRATE_DATABASE_URL không đọc được.");
  }
  if (
    target.protocol !== "mysql:" ||
    target.hostname !== "127.0.0.1" ||
    target.port !== "3307" ||
    target.username !== "helpdesk_migrator"
  ) {
    throw new Error(
      "MIGRATE_TARGET_DATABASE yêu cầu URL mysql:// tại 127.0.0.1:3307 với user helpdesk_migrator.",
    );
  }
  // Tham số như socket có thể đổi đường kết nối. Dò trên chuỗi gốc để bắt cả "?" hoặc "#" để trống.
  if (/[?#]/.test(url)) {
    throw new Error("MIGRATE_TARGET_DATABASE không nhận URL có query hoặc fragment.");
  }
  target.pathname = `/${database}`;
  return target.href;
}

// Prisma CLI dùng tài khoản migrator. Thiếu biến thì vẫn validate và generate được.
const baseUrl = process.env.MIGRATE_DATABASE_URL;
const targetDatabase = process.env.MIGRATE_TARGET_DATABASE;
const migrateUrl =
  targetDatabase === undefined ? baseUrl : withTargetDatabase(baseUrl, targetDatabase);

export default defineConfig({
  schema: "prisma/schema.prisma",
  ...(migrateUrl ? { datasource: { url: migrateUrl } } : {}),
});
