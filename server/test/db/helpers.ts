import { randomUUID } from "node:crypto";

import type { Prisma, PrismaClient } from "../../src/generated/prisma/client.js";
import { createPrismaClient } from "../../src/shared/db.js";

export const TEST_DATABASE = "helpdesk_test";
export const TEST_USER = "helpdesk_app";
// Container dùng một lần phải được tạo với đúng hostname này. Container dev không có hostname này.
export const DISPOSABLE_HOSTNAME = "helpdesk-db-disposable";

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "::1", "localhost"]);

// Thông báo của lỗi này không chứa URL hay mật khẩu.
export class TestDbConfigError extends Error {
  override name = "TestDbConfigError";
}

export interface TestDbConfig {
  url: string;
  disposable: boolean;
}

function parseUrl(value: string) {
  try {
    const url = new URL(value);
    return {
      protocol: url.protocol,
      host: url.hostname.replace(/^\[(.*)\]$/, "$1"),
      user: decodeURIComponent(url.username),
      database: decodeURIComponent(url.pathname.slice(1)),
      hasExtras: url.search !== "" || url.hash !== "",
    };
  } catch {
    // Bỏ lỗi gốc vì nó có thể chứa nguyên chuỗi kết nối.
    throw new TestDbConfigError("TEST_DATABASE_URL không đọc được.");
  }
}

// Chỉ đọc biến dành riêng cho test. Không lấy DATABASE_URL của ứng dụng để thay thế.
export function readTestDbConfig(env: Record<string, string | undefined>): TestDbConfig {
  const url = env.TEST_DATABASE_URL;
  if (!url) throw new TestDbConfigError("Thiếu TEST_DATABASE_URL.");

  const target = parseUrl(url);
  if (target.protocol !== "mysql:") throw new TestDbConfigError("Test DB phải dùng giao thức mysql://.");
  if (!LOOPBACK_HOSTS.has(target.host)) throw new TestDbConfigError("Test DB chỉ được ở host loopback.");
  if (target.database !== TEST_DATABASE) throw new TestDbConfigError(`Test DB phải là ${TEST_DATABASE}.`);
  if (target.user !== TEST_USER) throw new TestDbConfigError(`Test DB phải dùng tài khoản ${TEST_USER}.`);
  if (target.hasExtras) throw new TestDbConfigError("TEST_DATABASE_URL không nhận tham số bổ sung.");

  const flag = env.TEST_DB_DISPOSABLE;
  if (flag !== undefined && flag !== "" && flag !== "1") {
    throw new TestDbConfigError("TEST_DB_DISPOSABLE chỉ nhận giá trị 1 hoặc để trống.");
  }
  return { url, disposable: flag === "1" };
}

export interface TestDatabase {
  client: PrismaClient;
  disposable: boolean;
}

interface Identity {
  currentUser: string;
  databaseName: string;
  hostName: string;
}

// Kiểm cả URL lẫn server trước khi cho phép bất kỳ lệnh ghi nào.
export async function connectTestDatabase(): Promise<TestDatabase> {
  const config = readTestDbConfig(process.env);
  const client = createPrismaClient(config.url, { allowPublicKeyRetrieval: true });
  try {
    const [identity] = await client.$queryRaw<Identity[]>`
      SELECT CAST(CURRENT_USER() AS CHAR) AS currentUser,
             CAST(DATABASE() AS CHAR) AS databaseName,
             CAST(@@hostname AS CHAR) AS hostName
    `;
    if (identity?.currentUser.split("@")[0] !== TEST_USER) {
      throw new TestDbConfigError(`Server báo tài khoản không phải ${TEST_USER}.`);
    }
    if (identity.databaseName !== TEST_DATABASE) {
      throw new TestDbConfigError(`Server báo database không phải ${TEST_DATABASE}.`);
    }
    if (config.disposable && identity.hostName !== DISPOSABLE_HOSTNAME) {
      throw new TestDbConfigError("TEST_DB_DISPOSABLE=1 nhưng server không phải container dùng một lần.");
    }
  } catch (error) {
    await client.$disconnect();
    if (error instanceof TestDbConfigError) throw error;
    const code = readMysqlError(error)?.code ?? "không rõ";
    throw new TestDbConfigError(`Không kiểm được đích test, mã lỗi ${code}.`);
  }
  return { client, disposable: config.disposable };
}

export interface MysqlError {
  code: string;
  message: string;
}

function readMysqlError(error: unknown): MysqlError | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: unknown } } } | null)?.meta
    ?.driverAdapterError?.cause as { originalCode?: unknown; originalMessage?: unknown } | undefined;
  if (typeof cause?.originalCode !== "string") return null;
  return { code: cause.originalCode, message: String(cause.originalMessage) };
}

// Chờ một câu lệnh bị MySQL từ chối và trả mã lỗi gốc của MySQL.
export async function rejectedByMysql(operation: PromiseLike<unknown>): Promise<MysqlError> {
  try {
    await operation;
  } catch (error) {
    const mysqlError = readMysqlError(error);
    if (mysqlError) return mysqlError;
    throw error;
  }
  throw new Error("Câu lệnh lẽ ra phải bị MySQL từ chối nhưng đã thành công.");
}

class RollbackSignal extends Error {}

// Chạy trong một transaction rồi luôn hủy, kể cả khi mọi kiểm tra đạt.
export async function inRollback(
  client: PrismaClient,
  run: (tx: Prisma.TransactionClient) => Promise<void>,
): Promise<void> {
  try {
    await client.$transaction(
      async (tx) => {
        await run(tx);
        throw new RollbackSignal();
      },
      { timeout: 20_000 },
    );
  } catch (error) {
    if (!(error instanceof RollbackSignal)) throw error;
  }
}

export function createUser(tx: Prisma.TransactionClient, role: "CUSTOMER" | "AGENT" | "ADMIN") {
  return tx.user.create({
    data: {
      fullName: `Test ${role}`,
      email: `${role.toLowerCase()}-${randomUUID()}@example.test`,
      passwordHash: "khong-phai-hash-that",
      role,
      status: "ACTIVE",
    },
  });
}

const FIXED_TIME = new Date("2026-01-05T08:00:00.000Z");
const FIRST_RESPONSE_MINUTES = 60;
const RESOLUTION_MINUTES = 480;

const minutesLater = (minutes: number) => new Date(FIXED_TIME.getTime() + minutes * 60_000);

// Dữ liệu nền cho một ca. Policy để INACTIVE để các ca về policy ACTIVE tự quản lý.
export async function seedBase(tx: Prisma.TransactionClient) {
  const admin = await createUser(tx, "ADMIN");
  const customer = await createUser(tx, "CUSTOMER");
  const agent = await createUser(tx, "AGENT");
  const otherAgent = await createUser(tx, "AGENT");
  const supportPolicy = await tx.supportPolicy.create({
    data: { name: "Bảo hành test", coverageScope: "Lỗi phần mềm", warrantyDurationDays: 365, status: "ACTIVE" },
  });
  const project = await tx.project.create({
    data: {
      code: `T-${randomUUID()}`,
      name: "Dự án test",
      customerId: customer.id,
      handedOverAt: FIXED_TIME,
      supportPolicyId: supportPolicy.id,
    },
  });
  const slaPolicy = await tx.slaPolicy.create({
    data: {
      name: "SLA test",
      priority: "HIGH",
      firstResponseTargetMinutes: FIRST_RESPONSE_MINUTES,
      resolutionTargetMinutes: RESOLUTION_MINUTES,
      status: "INACTIVE",
      createdByUserId: admin.id,
      updatedByUserId: admin.id,
    },
  });
  return { admin, customer, agent, otherAgent, supportPolicy, project, slaPolicy };
}

export type Base = Awaited<ReturnType<typeof seedBase>>;

function ticketData(base: Base) {
  return {
    projectId: base.project.id,
    requesterId: base.customer.id,
    createdByUserId: base.customer.id,
    subject: "Ticket test",
    description: "Mô tả test",
  };
}

function proposalData(base: Base) {
  return {
    proposedPriority: "HIGH" as const,
    proposedSlaPolicyId: base.slaPolicy.id,
    proposedFirstResponseTargetMinutes: FIRST_RESPONSE_MINUTES,
    proposedResolutionTargetMinutes: RESOLUTION_MINUTES,
  };
}

export async function createPendingTicket(tx: Prisma.TransactionClient, base: Base) {
  const ticket = await tx.ticket.create({ data: { ...ticketData(base), intakeStatus: "PENDING_REVIEW" } });
  const review = await tx.ticketIntakeReview.create({ data: { ticketId: ticket.id, ...proposalData(base) } });
  return { ticket, review };
}

export async function createAcceptedTicket(tx: Prisma.TransactionClient, base: Base) {
  const ticket = await tx.ticket.create({
    data: {
      ...ticketData(base),
      intakeStatus: "ACCEPTED",
      processingStatus: "OPEN",
      priority: "HIGH",
      slaPolicyId: base.slaPolicy.id,
      firstResponseTargetMinutes: FIRST_RESPONSE_MINUTES,
      resolutionTargetMinutes: RESOLUTION_MINUTES,
      acceptedAt: FIXED_TIME,
    },
  });
  const review = await tx.ticketIntakeReview.create({
    data: { ticketId: ticket.id, ...proposalData(base), reviewedByUserId: base.admin.id, reviewedAt: FIXED_TIME },
  });
  const cycle = (slaType: "FIRST_RESPONSE" | "RESOLUTION", targetMinutes: number) =>
    tx.ticketSlaCycle.create({
      data: {
        ticketId: ticket.id,
        slaType,
        cycleNumber: 1,
        targetMinutes,
        startedAt: FIXED_TIME,
        dueAt: minutesLater(targetMinutes),
        status: "ACTIVE",
      },
    });
  const firstResponse = await cycle("FIRST_RESPONSE", FIRST_RESPONSE_MINUTES);
  const resolution = await cycle("RESOLUTION", RESOLUTION_MINUTES);
  return { ticket, review, firstResponse, resolution };
}
