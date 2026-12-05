// Chạy seed trên MySQL thật trong transaction luôn bị hủy. Cần database chưa có bản ghi demo.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  DEMO_PROJECTS,
  DEMO_USERS,
  SeedConflictError,
  seedDemoData,
} from "../../scripts/seed/demo-seed.js";
import type { Prisma, PrismaClient } from "../../src/generated/prisma/client.js";
import { verifyPassword } from "../../src/shared/password.js";
import { connectTestDatabase, createUser, inRollback } from "./helpers.js";

const PASSWORD = "mat-khau-demo-gia";
const NOW = new Date("2026-01-05T08:00:00.000Z");
const NOTHING = { users: 0, supportPolicies: 0, projects: 0, slaPolicies: 0 };
const EVERYTHING = { users: 5, supportPolicies: 3, projects: 6, slaPolicies: 4 };

const demoEmails = DEMO_USERS.map((user) => user.email);
const demoCodes = DEMO_PROJECTS.map((project) => project.code);

let client: PrismaClient;

beforeAll(async () => {
  ({ client } = await connectTestDatabase());
});

afterAll(async () => {
  await client?.$disconnect();
});

const seed = (tx: Prisma.TransactionClient) => seedDemoData(tx, { password: PASSWORD, now: NOW });

async function countRows(tx: Prisma.TransactionClient) {
  return {
    users: await tx.user.count(),
    supportPolicies: await tx.supportPolicy.count(),
    projects: await tx.project.count(),
    slaPolicies: await tx.slaPolicy.count(),
    tickets: await tx.ticket.count(),
    notifications: await tx.userNotification.count(),
    auditLogs: await tx.auditLog.count(),
  };
}

// Seed phải dừng vì xung đột và không ghi thêm dòng nào.
async function expectConflict(tx: Prisma.TransactionClient, message: string) {
  const before = await countRows(tx);
  const error = await seed(tx).then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(SeedConflictError);
  expect((error as Error).message).toContain(message);
  expect(await countRows(tx)).toEqual(before);
}

describe("seedDemoData", () => {
  it("tạo đủ bộ demo, chạy lại không tạo thêm và rollback hủy cả nhóm", async () => {
    await inRollback(client, async (tx) => {
      const before = await countRows(tx);

      expect(await seed(tx)).toEqual({ created: EVERYTHING, differences: [] });
      expect(await seed(tx)).toEqual({ created: NOTHING, differences: [] });
      expect(await countRows(tx)).toEqual({
        ...before,
        users: before.users + 5,
        supportPolicies: before.supportPolicies + 3,
        projects: before.projects + 6,
        slaPolicies: before.slaPolicies + 4,
      });

      const users = await tx.user.findMany({ where: { email: { in: demoEmails } } });
      expect(users.map((user) => user.status)).toEqual(Array(5).fill("ACTIVE"));
      expect(new Set(users.map((user) => user.passwordHash.split("$")[4])).size).toBe(5);
      for (const user of users) {
        await expect(verifyPassword(PASSWORD, user.passwordHash)).resolves.toBe(true);
      }

      const sla = await tx.slaPolicy.findMany({ where: { status: "ACTIVE" } });
      expect(
        Object.fromEntries(
          sla.map((p) => [p.priority, [p.firstResponseTargetMinutes, p.resolutionTargetMinutes]]),
        ),
      ).toEqual({ LOW: [480, 4320], MEDIUM: [240, 1440], HIGH: [60, 480], URGENT: [15, 240] });

      const projects = await tx.project.findMany({
        where: { code: { in: demoCodes } },
        include: { customer: true, supportPolicy: true },
        orderBy: { code: "asc" },
      });
      expect(
        projects.map((p) => [
          p.code,
          p.customer.email,
          p.supportPolicy.status,
          p.supportPolicy.warrantyDurationDays,
          p.handedOverAt === null ? null : (NOW.getTime() - p.handedOverAt.getTime()) / 86_400_000,
        ]),
      ).toEqual([
        ["PRJ-DEMO-001", "customer@example.test", "ACTIVE", null, 30],
        ["PRJ-DEMO-002", "customer@example.test", "ACTIVE", 90, 10],
        ["PRJ-DEMO-003", "customer@example.test", "ACTIVE", 90, 200],
        ["PRJ-DEMO-004", "customer@example.test", "ACTIVE", null, null],
        ["PRJ-DEMO-005", "customer@example.test", "INACTIVE", null, 30],
        ["PRJ-DEMO-101", "customer-b@example.test", "ACTIVE", null, 30],
      ]);
    });

    await expect(client.user.count({ where: { email: { in: demoEmails } } })).resolves.toBe(0);
    await expect(client.project.count({ where: { code: { in: demoCodes } } })).resolves.toBe(0);
  });

  it("chỉ bổ sung bản ghi thiếu và giữ dữ liệu đã sửa", async () => {
    await inRollback(client, async (tx) => {
      await seed(tx);
      const changed = await tx.user.update({
        where: { email: "agent@example.test" },
        data: { fullName: "Tên đã sửa", passwordHash: "bam-da-doi" },
      });
      await tx.project.delete({ where: { code: "PRJ-DEMO-101" } });
      await tx.slaPolicy.updateMany({
        where: { priority: "LOW", status: "ACTIVE" },
        data: { resolutionTargetMinutes: 9999 },
      });

      const report = await seed(tx);

      expect(report.created).toEqual({ ...NOTHING, projects: 1 });
      expect(report.differences).toEqual([
        "SLA ACTIVE LOW đang là 480/9999 phút, bộ demo là 480/4320 phút.",
      ]);
      await expect(tx.user.findUniqueOrThrow({ where: { id: changed.id } })).resolves.toMatchObject({
        fullName: "Tên đã sửa",
        passwordHash: "bam-da-doi",
      });
    });
  });

  it.each([
    ["vai trò khác", { role: "AGENT", status: "ACTIVE" }],
    ["tài khoản không hoạt động", { role: "CUSTOMER", status: "INACTIVE" }],
  ] as const)("dừng khi email demo đã tồn tại với %s", async (_name, existing) => {
    await inRollback(client, async (tx) => {
      await tx.user.create({
        data: {
          fullName: "Đã có",
          email: "customer-b@example.test",
          passwordHash: "khong-phai-hash-that",
          ...existing,
        },
      });

      await expectConflict(tx, "customer-b@example.test");
    });
  });

  it("dừng khi mã dự án demo thuộc Customer khác", async () => {
    await inRollback(client, async (tx) => {
      const other = await createUser(tx, "CUSTOMER");
      const policy = await tx.supportPolicy.create({
        data: { name: "Chính sách khác", coverageScope: "Lỗi phần mềm", status: "ACTIVE" },
      });
      await tx.project.create({
        data: { code: "PRJ-DEMO-101", name: "Đã có", customerId: other.id, supportPolicyId: policy.id },
      });

      await expectConflict(tx, "PRJ-DEMO-101");
    });
  });

  it("dừng khi có hai chính sách hỗ trợ trùng tên demo", async () => {
    await inRollback(client, async (tx) => {
      const data = { name: "Bảo trì phần mềm cơ bản", coverageScope: "Lỗi phần mềm", status: "ACTIVE" as const };
      await tx.supportPolicy.create({ data });
      await tx.supportPolicy.create({ data });

      await expectConflict(tx, "Bảo trì phần mềm cơ bản");
    });
  });
});
