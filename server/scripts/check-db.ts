// Smoke check: kết nối bằng Prisma Client và adapter với tài khoản của ứng dụng. Chỉ đọc.
import { parseArgs } from "node:util";

import { createPrismaClient, DbConfigError } from "../src/shared/db.js";

const EXPECTED_USER = "helpdesk_app";
const USAGE =
  "Cách dùng: npm run db:check -- --expect-database=<tên database> [--allow-public-key-retrieval]";

interface Identity {
  currentUser: string | null;
  databaseName: string | null;
  serverVersion: string | null;
}

function readArgs() {
  try {
    const { values } = parseArgs({
      options: {
        "expect-database": { type: "string" },
        "allow-public-key-retrieval": { type: "boolean", default: false },
      },
    });
    const expectedDatabase = values["expect-database"];
    if (expectedDatabase === undefined || !/^[A-Za-z0-9_]+$/.test(expectedDatabase)) return null;
    return { expectedDatabase, allowPublicKeyRetrieval: values["allow-public-key-retrieval"] };
  } catch {
    return null;
  }
}

// Chỉ giữ tên và mã lỗi dạng ngắn. Không in message, stack hay lỗi lồng bên trong.
function describeError(error: unknown): string {
  if (error instanceof DbConfigError) return error.message;
  const safe = (value: unknown) =>
    typeof value === "string" && /^[A-Za-z0-9_]{1,60}$/.test(value) ? value : null;
  const name = error instanceof Error ? safe(error.name) : null;
  const code = typeof error === "object" && error !== null && "code" in error ? safe(error.code) : null;
  return `Lỗi ${name ?? "không xác định"}${code ? `, mã ${code}` : ""}.`;
}

function fail(message: string): void {
  console.error(`db:check thất bại. ${message}`);
  process.exitCode = 1;
}

async function main(): Promise<void> {
  const args = readArgs();
  if (args === null) return fail(USAGE);

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) return fail("Thiếu biến môi trường DATABASE_URL.");

  let client: ReturnType<typeof createPrismaClient> | undefined;
  try {
    client = createPrismaClient(databaseUrl, {
      allowPublicKeyRetrieval: args.allowPublicKeyRetrieval,
    });
    const rows = await client.$queryRaw<Identity[]>`
      SELECT CURRENT_USER() AS currentUser, DATABASE() AS databaseName, VERSION() AS serverVersion
    `;
    const identity = rows[0];
    // CURRENT_USER() có dạng user@host.
    const user = identity?.currentUser?.split("@")[0];

    if (user !== EXPECTED_USER) {
      return fail(`Tài khoản đang dùng không phải ${EXPECTED_USER}.`);
    }
    if (identity?.databaseName !== args.expectedDatabase) {
      return fail(`Database đang dùng không phải ${args.expectedDatabase}.`);
    }
    console.log(
      `db:check đạt. user=${identity.currentUser} database=${identity.databaseName} version=${identity.serverVersion}`,
    );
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

await main();
