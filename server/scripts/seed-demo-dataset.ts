// Seed bộ dữ liệu demo đầy đủ (2 Admin, 40 Agent, 25 Customer, 50 dự án, 120 ticket). Có ghi dữ liệu.
// Chạy tay, không có trong khởi động API hay CD. Không có lệnh xóa hay reset: nếu cần dọn, làm riêng và có duyệt.
//   npm run db:seed:dataset -- --dry-run
//   npm run db:seed:dataset -- --database=helpdesk_dev --confirm=create-demo-dataset
import { parseArgs } from "node:util";

import { createPrismaClient, DbConfigError } from "../src/shared/db.js";
import { hashPassword } from "../src/shared/password.js";
import {
  buildDemoDataset,
  DEFAULT_SLA_MINUTES,
  DEMO_EMAIL_DOMAIN,
  type DatasetSummary,
  type SlaByPriority,
  summarizeDataset,
  validateDemoDataset,
} from "./seed/demo-dataset.js";
import { assertSandboxDatabase, writeDemoDataset } from "./seed/demo-dataset-writer.js";
import { SeedConflictError } from "./seed/demo-seed.js";

export const CONFIRM_PHRASE = "create-demo-dataset";
const DEFAULT_TARGET = { host: "127.0.0.1", port: "3307", database: "helpdesk_dev", user: "helpdesk_app" } as const;
const MIN_PASSWORD_LENGTH = 12;
const USAGE =
  `Cách dùng: npm run db:seed:dataset -- --dry-run\n` +
  `       npm run db:seed:dataset -- --database=<tên> --confirm=${CONFIRM_PHRASE} [--allow-target=<host>:<port>/<tên>] [--allow-public-key-retrieval]`;

// Thông báo của lỗi này không chứa URL hay mật khẩu nên in ra được.
export class DatasetSeedConfigError extends Error {
  override name = "DatasetSeedConfigError";
}

export type DatasetSeedConfig =
  | { mode: "dry-run" }
  | {
      mode: "write";
      databaseUrl: string;
      password: string;
      allowPublicKeyRetrieval: boolean;
      target: { host: string; port: string; database: string; user: string };
    };

function readArgs(args: string[]) {
  try {
    return parseArgs({
      args,
      options: {
        "dry-run": { type: "boolean", default: false },
        database: { type: "string" },
        confirm: { type: "string" },
        "allow-target": { type: "string" },
        "allow-public-key-retrieval": { type: "boolean", default: false },
      },
    }).values;
  } catch {
    throw new DatasetSeedConfigError(USAGE);
  }
}

export function readDatasetSeedConfig(args: string[], env: Record<string, string | undefined>): DatasetSeedConfig {
  const values = readArgs(args);
  if (values["dry-run"]) {
    if (values.database !== undefined || values.confirm !== undefined || values["allow-target"] !== undefined) {
      throw new DatasetSeedConfigError("--dry-run không kết hợp với tham số ghi DB.");
    }
    return { mode: "dry-run" };
  }
  if (values.confirm !== CONFIRM_PHRASE) {
    throw new DatasetSeedConfigError(`Thiếu --confirm=${CONFIRM_PHRASE}. ${USAGE}`);
  }
  if (!values.database) throw new DatasetSeedConfigError(`Thiếu --database. ${USAGE}`);

  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new DatasetSeedConfigError("Thiếu biến môi trường DATABASE_URL.");
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    // Bỏ lỗi gốc vì nó có thể chứa nguyên chuỗi kết nối.
    throw new DatasetSeedConfigError("DATABASE_URL không đọc được.");
  }
  if (url.protocol !== "mysql:") throw new DatasetSeedConfigError("DATABASE_URL phải dùng giao thức mysql://.");
  if (/[?#]/.test(databaseUrl)) throw new DatasetSeedConfigError("DATABASE_URL không được có query hoặc fragment.");
  const target = {
    host: url.hostname,
    port: url.port || "3306",
    database: url.pathname.replace(/^\//, ""),
    user: decodeURIComponent(url.username),
  };
  if (target.user !== DEFAULT_TARGET.user) {
    throw new DatasetSeedConfigError(`Seed chỉ chạy bằng tài khoản ứng dụng ${DEFAULT_TARGET.user}, không dùng tài khoản migration hay root.`);
  }
  if (target.database !== values.database) {
    throw new DatasetSeedConfigError("--database không khớp database trong DATABASE_URL.");
  }
  const label = `${target.host}:${target.port}/${target.database}`;
  const isDefault =
    target.host === DEFAULT_TARGET.host && target.port === DEFAULT_TARGET.port && target.database === DEFAULT_TARGET.database;
  if (!isDefault && values["allow-target"] !== label) {
    throw new DatasetSeedConfigError(
      `Đích ${label} không phải đích mặc định ${DEFAULT_TARGET.host}:${DEFAULT_TARGET.port}/${DEFAULT_TARGET.database}. ` +
        "Chỉ ghi đích khác khi truyền đúng --allow-target=<host>:<port>/<tên> và database đó là sandbox chỉ có dữ liệu giả.",
    );
  }

  const password = env.SEED_DEMO_PASSWORD;
  if (!password) throw new DatasetSeedConfigError("Thiếu biến môi trường SEED_DEMO_PASSWORD.");
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new DatasetSeedConfigError(`SEED_DEMO_PASSWORD cần ít nhất ${MIN_PASSWORD_LENGTH} ký tự.`);
  }
  if (/[<>]/.test(password)) {
    throw new DatasetSeedConfigError("SEED_DEMO_PASSWORD còn dạng giá trị mẫu, không dùng ký tự < hoặc >.");
  }
  return {
    mode: "write",
    databaseUrl,
    password,
    allowPublicKeyRetrieval: values["allow-public-key-retrieval"] === true,
    target,
  };
}

// Chỉ giữ tên và mã lỗi dạng ngắn. Không in message, stack hay lỗi lồng bên trong.
function describeError(error: unknown): string {
  if (error instanceof DatasetSeedConfigError || error instanceof SeedConflictError || error instanceof DbConfigError) {
    return error.message;
  }
  const safe = (value: unknown) => (typeof value === "string" && /^[A-Za-z0-9_]{1,60}$/.test(value) ? value : null);
  const name = error instanceof Error ? safe(error.name) : null;
  const code = typeof error === "object" && error !== null && "code" in error ? safe(error.code) : null;
  return `Lỗi ${name ?? "không xác định"}${code ? `, mã ${code}` : ""}.`;
}

export function formatSummary(summary: DatasetSummary): string {
  const lines = [
    `Tài khoản: Admin=${summary.users.ADMIN} Agent=${summary.users.AGENT} Customer=${summary.users.CUSTOMER}; dự án=${summary.projects}`,
    `Ticket: tổng=${summary.tickets}; ${Object.entries(summary.byStatus)
      .map(([status, count]) => `${status}=${count}`)
      .join(" ")}`,
    `Phân công: đã giao=${summary.assigned} (mỗi Agent ${summary.perAgentMin}-${summary.perAgentMax}); OPEN chưa giao=${summary.openUnassigned}`,
    `Claim: ${Object.entries(summary.claims)
      .map(([status, count]) => `${status}=${count}`)
      .join(" ")}`,
    `Tin nhắn: công khai=${summary.messages.public} nội bộ=${summary.messages.internal}; sự kiện=${summary.events}; audit=${summary.audits}`,
    `Thông báo: tổng=${summary.notifications.total} đã đọc=${summary.notifications.read} chưa đọc=${summary.notifications.unread}`,
    `Chu kỳ SLA: ${Object.entries(summary.cycles)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, count]) => `${key}=${count}`)
      .join(" ")}`,
  ];
  return lines.join("\n");
}

function dryRun(): void {
  const sla = {} as SlaByPriority;
  for (const [priority, minutes] of Object.entries(DEFAULT_SLA_MINUTES)) {
    sla[priority as keyof SlaByPriority] = {
      id: `@sla:${priority}`,
      firstResponseTargetMinutes: minutes.first,
      resolutionTargetMinutes: minutes.resolution,
    };
  }
  const dataset = buildDemoDataset({ now: new Date(), sla });
  const problems = validateDemoDataset(dataset);
  if (problems.length > 0) throw new Error(`Kế hoạch vi phạm bất biến: ${problems.slice(0, 3).join(" | ")}`);
  console.log("db:seed:dataset --dry-run: không kết nối DB, không ghi gì. Kế hoạch sẽ tạo:");
  console.log(formatSummary(summarizeDataset(dataset)));
  console.log(`Email demo: <admin|agent|customer>NN@${DEMO_EMAIL_DOMAIN}; mật khẩu lấy từ SEED_DEMO_PASSWORD (không in).`);
}

async function main(): Promise<void> {
  let client: ReturnType<typeof createPrismaClient> | undefined;
  try {
    const config = readDatasetSeedConfig(process.argv.slice(2), process.env);
    if (config.mode === "dry-run") {
      dryRun();
      return;
    }
    // Băm trước khi mở transaction để không giữ khóa trong lúc tính toán nặng. Mỗi tài khoản một muối riêng.
    const hashes = new Map<string, string>();
    const keys = [
      ...Array.from({ length: 2 }, (_, i) => `admin${String(i + 1).padStart(2, "0")}`),
      ...Array.from({ length: 40 }, (_, i) => `agent${String(i + 1).padStart(2, "0")}`),
      ...Array.from({ length: 25 }, (_, i) => `customer${String(i + 1).padStart(2, "0")}`),
    ];
    for (const key of keys) hashes.set(key, await hashPassword(config.password));

    client = createPrismaClient(config.databaseUrl, { allowPublicKeyRetrieval: config.allowPublicKeyRetrieval });
    const report = await client.$transaction(
      async (tx) => {
        const [identity] = await tx.$queryRaw<{ currentUser: string; databaseName: string }[]>`
          SELECT CAST(CURRENT_USER() AS CHAR) AS currentUser, CAST(DATABASE() AS CHAR) AS databaseName
        `;
        if (identity?.currentUser.split("@")[0] !== config.target.user || identity.databaseName !== config.target.database) {
          throw new DatasetSeedConfigError("Server báo tài khoản hoặc database không đúng đích seed.");
        }
        await assertSandboxDatabase(tx);
        return writeDemoDataset(tx, {
          now: new Date(),
          passwordHash: (key) => {
            const hash = hashes.get(key);
            if (!hash) throw new Error("Thiếu bản băm mật khẩu cho tài khoản demo.");
            return hash;
          },
        });
      },
      // Serializable để hai lần seed chạy cùng lúc không tạo bản ghi trùng.
      { isolationLevel: "Serializable", timeout: 180_000, maxWait: 30_000 },
    );

    if (report.status === "ALREADY_PRESENT") {
      console.log("db:seed:dataset: bộ demo đã có đủ, không ghi gì thêm.");
    } else {
      console.log(
        `db:seed:dataset đạt. Đã tạo: ${Object.entries(report.created)
          .map(([name, count]) => `${name}=${count}`)
          .join(" ")}`,
      );
    }
  } catch (error) {
    console.error(`db:seed:dataset thất bại. ${describeError(error)}`);
    process.exitCode = 1;
  } finally {
    try {
      await client?.$disconnect();
    } catch (error) {
      console.error(`db:seed:dataset: không đóng được kết nối. ${describeError(error)}`);
      process.exitCode = 1;
    }
  }
}

// Test import file này để kiểm cấu hình nên chỉ chạy khi được gọi trực tiếp.
if (import.meta.main) await main();
