import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { defineConfig } from "prisma/config";

const envFile = fileURLToPath(new URL(".env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

// Prisma CLI dùng tài khoản migrator. Thiếu biến thì vẫn validate và generate được.
const migrateUrl = process.env.MIGRATE_DATABASE_URL;

export default defineConfig({
  schema: "prisma/schema.prisma",
  ...(migrateUrl ? { datasource: { url: migrateUrl } } : {}),
});
