// Seed dữ liệu demo vào database dev local bằng tài khoản của ứng dụng. Có ghi dữ liệu.
import { parseArgs } from "node:util";

import { createPrismaClient, DbConfigError } from "../src/shared/db.js";
import { SeedConflictError, seedDemoData } from "./seed/demo-seed.js";

const TARGET = {
  database: "helpdesk_dev",
  host: "127.0.0.1",
  port: "3307",
  user: "helpdesk_app",
} as const;
const MIN_PASSWORD_LENGTH = 12;
const USAGE = `Cách dùng: npm run db:seed -- --database=${TARGET.database} [--allow-public-key-retrieval]`;

// Thông báo của lỗi này không chứa URL hay mật khẩu nên in ra được.
export class SeedConfigError extends Error {
  override name = "SeedConfigError";
}

export interface SeedConfig {
  databaseUrl: string;
  password: string;
  allowPublicKeyRetrieval: boolean;
}

function readArgs(args: string[]) {
  try {
    const { values } = parseArgs({
      args,
      options: {
        database: { type: "string" },
        "allow-public-key-retrieval": { type: "boolean", default: false },
      },
    });
    return values;
  } catch {
    throw new SeedConfigError(USAGE);
  }
}

function assertTargetUrl(value: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    // Bỏ lỗi gốc vì nó có thể chứa nguyên chuỗi kết nối.
    throw new SeedConfigError("DATABASE_URL không đọc được.");
  }
  if (
    url.protocol !== "mysql:" ||
    url.hostname !== TARGET.host ||
    url.port !== TARGET.port ||
    url.username !== TARGET.user ||
    url.pathname !== `/${TARGET.database}`
  ) {
    throw new SeedConfigError(
      `DATABASE_URL phải là mysql:// tại ${TARGET.host}:${TARGET.port}, user ${TARGET.user}, database ${TARGET.database}.`,
    );
  }
  if (/[?#]/.test(value)) throw new SeedConfigError("DATABASE_URL không được có query hoặc fragment.");
}

export function readSeedConfig(args: string[], env: Record<string, string | undefined>): SeedConfig {
  const values = readArgs(args);
  if (values.database !== TARGET.database) {
    throw new SeedConfigError(`Seed chỉ chạy với --database=${TARGET.database}. ${USAGE}`);
  }

  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new SeedConfigError("Thiếu biến môi trường DATABASE_URL.");
  assertTargetUrl(databaseUrl);

  const password = env.SEED_DEMO_PASSWORD;
  if (!password) throw new SeedConfigError("Thiếu biến môi trường SEED_DEMO_PASSWORD.");
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new SeedConfigError(`SEED_DEMO_PASSWORD cần ít nhất ${MIN_PASSWORD_LENGTH} ký tự.`);
  }
  if (/[<>]/.test(password)) {
    throw new SeedConfigError("SEED_DEMO_PASSWORD còn dạng giá trị mẫu, không dùng ký tự < hoặc >.");
  }

  return {
    databaseUrl,
    password,
    allowPublicKeyRetrieval: values["allow-public-key-retrieval"] === true,
  };
}

// Chỉ giữ tên và mã lỗi dạng ngắn. Không in message, stack hay lỗi lồng bên trong.
function describeError(error: unknown): string {
  if (
    error instanceof SeedConfigError ||
    error instanceof SeedConflictError ||
    error instanceof DbConfigError
  ) {
    return error.message;
  }
  const safe = (value: unknown) =>
    typeof value === "string" && /^[A-Za-z0-9_]{1,60}$/.test(value) ? value : null;
  const name = error instanceof Error ? safe(error.name) : null;
  const code = typeof error === "object" && error !== null && "code" in error ? safe(error.code) : null;
  return `Lỗi ${name ?? "không xác định"}${code ? `, mã ${code}` : ""}.`;
}

function fail(message: string): void {
  console.error(`db:seed thất bại. ${message}`);
  process.exitCode = 1;
}

async function main(): Promise<void> {
  let client: ReturnType<typeof createPrismaClient> | undefined;
  try {
    const config = readSeedConfig(process.argv.slice(2), process.env);
    client = createPrismaClient(config.databaseUrl, {
      allowPublicKeyRetrieval: config.allowPublicKeyRetrieval,
    });
    const report = await client.$transaction(
      async (tx) => {
        const [identity] = await tx.$queryRaw<{ currentUser: string; databaseName: string }[]>`
          SELECT CAST(CURRENT_USER() AS CHAR) AS currentUser, CAST(DATABASE() AS CHAR) AS databaseName
        `;
        if (identity?.currentUser.split("@")[0] !== TARGET.user || identity.databaseName !== TARGET.database) {
          throw new SeedConfigError("Server báo tài khoản hoặc database không đúng đích seed.");
        }
        return seedDemoData(tx, { password: config.password });
      },
      // Serializable để hai lần seed chạy cùng lúc không tạo bản ghi trùng.
      { isolationLevel: "Serializable", timeout: 30_000 },
    );

    const { users, supportPolicies, projects, slaPolicies } = report.created;
    console.log(
      `db:seed đạt. Đã tạo users=${users} support_policies=${supportPolicies} projects=${projects} sla_policies=${slaPolicies}.`,
    );
    for (const difference of report.differences) console.log(`Giữ nguyên: ${difference}`);
  } catch (error) {
    fail(describeError(error));
  } finally {
    try {
      await client?.$disconnect();
    } catch (error) {
      fail(`Không đóng được kết nối. ${describeError(error)}`);
    }
  }
}

// Test import file này để kiểm cấu hình nên chỉ chạy khi được gọi trực tiếp.
if (import.meta.main) await main();
