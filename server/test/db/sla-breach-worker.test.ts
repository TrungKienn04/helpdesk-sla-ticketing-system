// Test MySQL thật cho worker SLA. Chỉ chạy trong test:db và chỉ trên helpdesk_test.
// Fixture được commit thật, dọn theo ID trong Registry rồi đối chiếu baseline.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { createSlaBreachRepository } from "../../src/modules/sla/sla-breach.repository.js";
import { connectTestDatabase } from "./helpers.js";
import {
  type Fixtures,
  type Registry,
  assertCleanSlate,
  cleanupFixtures,
  createFixtures,
  emptyRegistry,
} from "./ticket-fixtures.js";

const AT = new Date("2026-12-08T12:00:00.000Z");
const MINUTE = 60_000;

let client: PrismaClient | undefined;
let fixtures: Fixtures;
let baseline: Record<string, number>;
const registry: Registry = emptyRegistry();

async function counts(db: PrismaClient): Promise<Record<string, number>> {
  return {
    users: await db.user.count(),
    supportPolicies: await db.supportPolicy.count(),
    slaPolicies: await db.slaPolicy.count(),
    projects: await db.project.count(),
    tickets: await db.ticket.count(),
    intakeReviews: await db.ticketIntakeReview.count(),
    claims: await db.ticketClaimRequest.count(),
    assignments: await db.ticketAssignmentHistory.count(),
    messages: await db.ticketMessage.count(),
    slaCycles: await db.ticketSlaCycle.count(),
    slaPauses: await db.ticketSlaPause.count(),
    events: await db.ticketEvent.count(),
    notifications: await db.userNotification.count(),
    auditLogs: await db.auditLog.count(),
  };
}

async function createTicketWithCycles(
  db: PrismaClient,
  options: {
    processingStatus: "OPEN" | "IN_PROGRESS" | "WAITING_FOR_CUSTOMER";
    firstDueAt: Date;
    resolutionDueAt: Date;
    resolutionStatus?: "ACTIVE" | "PAUSED";
  },
) {
  const startedAt = new Date(AT.getTime() - 2 * 60 * MINUTE);
  const ticket = await db.ticket.create({
    data: {
      projectId: fixtures.projects.ok.id,
      requesterId: fixtures.customerA.id,
      createdByUserId: fixtures.customerA.id,
      subject: "SLA worker integration fixture",
      description: "Dữ liệu kiểm worker SLA.",
      intakeStatus: "ACCEPTED",
      processingStatus: options.processingStatus,
      priority: "HIGH",
      slaPolicyId: fixtures.highPolicy.id,
      firstResponseTargetMinutes: 60,
      resolutionTargetMinutes: 480,
      acceptedAt: startedAt,
    },
  });
  registry.tickets.push(ticket.id);
  await db.ticketIntakeReview.create({
    data: {
      ticketId: ticket.id,
      proposedPriority: "HIGH",
      proposedSlaPolicyId: fixtures.highPolicy.id,
      proposedFirstResponseTargetMinutes: 60,
      proposedResolutionTargetMinutes: 480,
      reviewedByUserId: fixtures.admin.id,
      reviewedAt: startedAt,
    },
  });
  const first = await db.ticketSlaCycle.create({
    data: {
      ticketId: ticket.id,
      slaType: "FIRST_RESPONSE",
      cycleNumber: 1,
      targetMinutes: 60,
      startedAt,
      dueAt: options.firstDueAt,
      status: "ACTIVE",
    },
  });
  const resolution = await db.ticketSlaCycle.create({
    data: {
      ticketId: ticket.id,
      slaType: "RESOLUTION",
      cycleNumber: 1,
      targetMinutes: 480,
      startedAt,
      dueAt: options.resolutionDueAt,
      status: options.resolutionStatus ?? "ACTIVE",
    },
  });
  if (options.resolutionStatus === "PAUSED") {
    await db.ticketSlaPause.create({ data: { slaCycleId: resolution.id, pausedAt: startedAt } });
  }
  return { ticket, first, resolution };
}

beforeAll(async () => {
  ({ client } = await connectTestDatabase());
  await assertCleanSlate(client);
  baseline = await counts(client);
  fixtures = await createFixtures(client, registry);
});

afterAll(async () => {
  if (!client) return;
  try {
    await client.ticketSlaPause.deleteMany({ where: { slaCycle: { ticketId: { in: registry.tickets } } } });
    const report = await cleanupFixtures(client, registry);
    expect(report.failures).toEqual([]);
    expect(Object.values(report.residual).every((count) => count === 0)).toBe(true);
    expect(await counts(client)).toEqual(baseline);
  } finally {
    await client.$disconnect();
  }
});

describe("SLA breach worker trên MySQL", () => {
  it("ghi BREACHED và đúng một event STAFF_ONLY nguyên tử; chạy lại không nhân đôi", async () => {
    const { ticket, first, resolution } = await createTicketWithCycles(client!, {
      processingStatus: "OPEN",
      firstDueAt: new Date(AT.getTime() - MINUTE),
      resolutionDueAt: new Date(AT.getTime() - MINUTE),
    });
    const repo = createSlaBreachRepository(client!);

    await expect(repo.markDueCycles(AT, 100)).resolves.toMatchObject({ scanned: 2, marked: 2, failed: 0 });
    for (const cycleId of [first.id, resolution.id]) {
      const cycle = await client!.ticketSlaCycle.findUniqueOrThrow({ where: { id: cycleId } });
      expect(cycle).toMatchObject({ status: "BREACHED", breachedAt: AT, completedAt: null });
    }
    const events = await client!.ticketEvent.findMany({ where: { ticketId: ticket.id, eventType: "SLA_BREACHED" } });
    expect(events).toHaveLength(2);
    expect(events.every((event) => event.visibility === "STAFF_ONLY" && event.actorUserId === null)).toBe(true);

    await expect(repo.markDueCycles(AT, 100)).resolves.toMatchObject({ scanned: 0, marked: 0, failed: 0 });
    expect(await client!.ticketEvent.count({ where: { ticketId: ticket.id, eventType: "SLA_BREACHED" } })).toBe(2);
  });

  it("không vi phạm đúng hạn; First Response vẫn chạy khi chờ Customer nhưng Resolution đã pause không bị đánh dấu", async () => {
    const exact = await createTicketWithCycles(client!, {
      processingStatus: "OPEN",
      firstDueAt: AT,
      resolutionDueAt: new Date(AT.getTime() + MINUTE),
    });
    const waiting = await createTicketWithCycles(client!, {
      processingStatus: "WAITING_FOR_CUSTOMER",
      firstDueAt: new Date(AT.getTime() - MINUTE),
      resolutionDueAt: new Date(AT.getTime() - MINUTE),
      resolutionStatus: "PAUSED",
    });
    const repo = createSlaBreachRepository(client!);

    await expect(repo.markDueCycles(AT, 100)).resolves.toMatchObject({ scanned: 1, marked: 1, failed: 0 });
    expect((await client!.ticketSlaCycle.findUniqueOrThrow({ where: { id: exact.first.id } })).status).toBe("ACTIVE");
    expect((await client!.ticketSlaCycle.findUniqueOrThrow({ where: { id: waiting.first.id } })).status).toBe("BREACHED");
    expect((await client!.ticketSlaCycle.findUniqueOrThrow({ where: { id: waiting.resolution.id } })).status).toBe("PAUSED");
    expect(await client!.ticketEvent.count({ where: { ticketId: exact.ticket.id, eventType: "SLA_BREACHED" } })).toBe(0);
    expect(await client!.ticketEvent.count({ where: { ticketId: waiting.ticket.id, eventType: "SLA_BREACHED" } })).toBe(1);
  });

  it("hai worker đồng thời chỉ commit một event cho mỗi chu kỳ", async () => {
    const { ticket } = await createTicketWithCycles(client!, {
      processingStatus: "OPEN",
      firstDueAt: new Date(AT.getTime() - MINUTE),
      resolutionDueAt: new Date(AT.getTime() + MINUTE),
    });
    const first = createSlaBreachRepository(client!);
    const second = createSlaBreachRepository(client!);

    const results = await Promise.all([first.markDueCycles(AT, 100), second.markDueCycles(AT, 100)]);

    expect(results.reduce((sum, result) => sum + result.marked, 0)).toBe(1);
    expect(await client!.ticketEvent.count({ where: { ticketId: ticket.id, eventType: "SLA_BREACHED" } })).toBe(1);
  });

  it("keyset (dueAt, id): con trỏ bỏ qua ứng viên trước nó, kể cả khi cùng dueAt; poll không con trỏ quét lại từ đầu", async () => {
    const early = new Date(AT.getTime() - 3 * MINUTE);
    const late = new Date(AT.getTime() - 2 * MINUTE);
    const farFuture = new Date(AT.getTime() + 60 * MINUTE);
    // b và c cùng dueAt: chỉ id phân biệt thứ tự. Resolution còn hạn nên chỉ First Response là ứng viên.
    const a = await createTicketWithCycles(client!, { processingStatus: "OPEN", firstDueAt: early, resolutionDueAt: farFuture });
    const b = await createTicketWithCycles(client!, { processingStatus: "OPEN", firstDueAt: late, resolutionDueAt: farFuture });
    const c = await createTicketWithCycles(client!, { processingStatus: "OPEN", firstDueAt: late, resolutionDueAt: farFuture });
    expect(a.first.id < b.first.id && b.first.id < c.first.id).toBe(true);
    const repo = createSlaBreachRepository(client!);
    const statusOf = async (id: bigint) => (await client!.ticketSlaCycle.findUniqueOrThrow({ where: { id } })).status;

    // Cùng dueAt với b nhưng id lớn hơn: chỉ c. Nhánh `dueAt = x AND id > y`.
    await expect(repo.markDueCycles(AT, 10, { dueAt: late, id: b.first.id })).resolves.toEqual({
      scanned: 1,
      marked: 1,
      failed: 0,
      nextCursor: { dueAt: late, id: c.first.id },
    });
    expect([await statusOf(a.first.id), await statusOf(b.first.id), await statusOf(c.first.id)]).toEqual([
      "ACTIVE",
      "ACTIVE",
      "BREACHED",
    ]);

    // dueAt lớn hơn con trỏ: b (a bị bỏ qua dù vẫn quá hạn, c đã BREACHED). Nhánh `dueAt > x`.
    await expect(repo.markDueCycles(AT, 10, { dueAt: early, id: a.first.id })).resolves.toEqual({
      scanned: 1,
      marked: 1,
      failed: 0,
      nextCursor: { dueAt: late, id: b.first.id },
    });
    expect([await statusOf(a.first.id), await statusOf(b.first.id)]).toEqual(["ACTIVE", "BREACHED"]);

    // Không con trỏ (poll mới sau khi quét hết): ứng viên bị bỏ qua được thử lại, rồi hết ứng viên.
    await expect(repo.markDueCycles(AT, 10)).resolves.toEqual({
      scanned: 1,
      marked: 1,
      failed: 0,
      nextCursor: { dueAt: early, id: a.first.id },
    });
    expect(await statusOf(a.first.id)).toBe("BREACHED");
    await expect(repo.markDueCycles(AT, 10)).resolves.toEqual({ scanned: 0, marked: 0, failed: 0, nextCursor: null });
    for (const { ticket } of [a, b, c]) {
      expect(await client!.ticketEvent.count({ where: { ticketId: ticket.id, eventType: "SLA_BREACHED" } })).toBe(1);
    }
  });
});
