// Kiểm ràng buộc trên MySQL thật. Mọi ca ghi dữ liệu chạy trong transaction rồi rollback.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Prisma } from "../../src/generated/prisma/client.js";
import {
  type Base,
  connectTestDatabase,
  createAcceptedTicket,
  createPendingTicket,
  createUser,
  inRollback,
  rejectedByMysql,
  seedBase,
  type TestDatabase,
} from "./helpers.js";

const DUPLICATE = "1062";
const OUT_OF_RANGE = "1264";
const PARENT_REFERENCED = "1451";
const PARENT_MISSING = "1452";
const GENERATED_WRITE = "3105";
const CHECK_VIOLATED = "3819";
const ACCESS_DENIED = "1142";

let db: TestDatabase;

beforeAll(async () => {
  db = await connectTestDatabase();
});

afterAll(async () => {
  await db?.client.$disconnect();
});

const scenario = (run: (tx: Prisma.TransactionClient, base: Base) => Promise<void>) => () =>
  inRollback(db.client, async (tx) => run(tx, await seedBase(tx)));

async function expectRejected(operation: PromiseLike<unknown>, code: string, detail?: string) {
  const error = await rejectedByMysql(operation);
  expect(error.code, error.message).toBe(code);
  if (detail) expect(error.message).toContain(detail);
}

describe("rollback", () => {
  it("không để lại dữ liệu", async () => {
    let email = "";
    await inRollback(db.client, async (tx) => {
      email = (await createUser(tx, "CUSTOMER")).email;
      expect(await tx.user.count({ where: { email } })).toBe(1);
    });
    expect(await db.client.user.count({ where: { email } })).toBe(0);
  });
});

describe("luồng hợp lệ", () => {
  it(
    "ghi được ticket chờ duyệt, ticket đã nhận, phân công, SLA và lịch sử",
    scenario(async (tx, base) => {
      const pending = await createPendingTicket(tx, base);
      expect(pending.ticket.processingStatus).toBeNull();

      const { ticket, resolution } = await createAcceptedTicket(tx, base);
      const claim = await tx.ticketClaimRequest.create({
        data: { ticketId: ticket.id, agentId: base.agent.id, status: "PENDING", requestedAt: new Date() },
      });
      expect(claim.pendingMarker).toBe(1);

      const approved = await tx.ticketClaimRequest.update({
        where: { id: claim.id },
        data: { status: "APPROVED", reviewedByUserId: base.admin.id, reviewedAt: new Date() },
      });
      expect(approved.pendingMarker).toBeNull();

      await tx.ticket.update({ where: { id: ticket.id }, data: { assignedAgentId: base.agent.id } });
      await tx.ticketAssignmentHistory.create({
        data: {
          ticketId: ticket.id,
          newAgentId: base.agent.id,
          changedByUserId: base.admin.id,
          claimRequestId: claim.id,
          source: "CLAIM_APPROVAL",
          changedAt: new Date(),
        },
      });
      const message = await tx.ticketMessage.create({
        data: { ticketId: ticket.id, authorUserId: base.agent.id, visibility: "PUBLIC", body: "Phản hồi test" },
      });
      const pause = await tx.ticketSlaPause.create({
        data: { slaCycleId: resolution.id, pausedAt: new Date("2026-01-05T09:00:00.000Z") },
      });
      expect(pause.openMarker).toBe(1);
      const closed = await tx.ticketSlaPause.update({
        where: { id: pause.id },
        data: { resumedAt: new Date("2026-01-05T10:00:00.000Z") },
      });
      expect(closed.openMarker).toBeNull();

      await tx.ticketEvent.create({
        data: {
          ticketId: ticket.id,
          actorUserId: base.agent.id,
          eventType: "TEST_EVENT",
          visibility: "STAFF_ONLY",
          relatedMessageId: message.id,
          metadata: { source: "test" },
        },
      });
      await tx.userNotification.create({
        data: {
          recipientUserId: base.customer.id,
          ticketId: ticket.id,
          eventType: "TEST_EVENT",
          title: "Thông báo test",
          body: "Nội dung test",
        },
      });
      await tx.auditLog.create({
        data: { actorUserId: base.admin.id, action: "TEST", targetType: "TICKET", targetId: String(ticket.id) },
      });
    }),
  );
});

describe("claim chờ duy nhất theo ticket và Agent", () => {
  const insertClaim = (tx: Prisma.TransactionClient, ticketId: bigint, agentId: bigint) =>
    tx.$executeRaw`
      INSERT INTO ticket_claim_requests (ticket_id, agent_id, status, requested_at, updated_at)
      VALUES (${ticketId}, ${agentId}, 'PENDING', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
    `;
  const cancelPending = (tx: Prisma.TransactionClient, ticketId: bigint, agentId: bigint) =>
    tx.ticketClaimRequest.updateMany({ where: { ticketId, agentId, status: "PENDING" }, data: { status: "CANCELLED" } });

  it(
    "chặn claim PENDING trùng, cho phép Agent khác",
    scenario(async (tx, base) => {
      const { ticket } = await createAcceptedTicket(tx, base);
      await insertClaim(tx, ticket.id, base.agent.id);
      await expectRejected(
        insertClaim(tx, ticket.id, base.agent.id),
        DUPLICATE,
        "ticket_claim_requests_ticket_id_agent_id_pending_marker_key",
      );
      await insertClaim(tx, ticket.id, base.otherAgent.id);
      expect(await tx.ticketClaimRequest.count({ where: { ticketId: ticket.id } })).toBe(2);
    }),
  );

  it(
    "giữ lịch sử và cho gửi lại sau khi claim cũ không còn PENDING",
    scenario(async (tx, base) => {
      const { ticket } = await createAcceptedTicket(tx, base);
      await insertClaim(tx, ticket.id, base.agent.id);
      await cancelPending(tx, ticket.id, base.agent.id);
      await insertClaim(tx, ticket.id, base.agent.id);
      await cancelPending(tx, ticket.id, base.agent.id);
      await insertClaim(tx, ticket.id, base.agent.id);
      expect(await tx.ticketClaimRequest.count({ where: { ticketId: ticket.id, status: "CANCELLED" } })).toBe(2);
      await expectRejected(
        tx.$executeRaw`UPDATE ticket_claim_requests SET status = 'PENDING' WHERE ticket_id = ${ticket.id}`,
        DUPLICATE,
      );
    }),
  );
});

describe("một SLA policy ACTIVE cho mỗi priority", () => {
  const addPolicy = (tx: Prisma.TransactionClient, base: Base, priority: string, status: string) =>
    tx.$executeRaw`
      INSERT INTO sla_policies (name, priority, first_response_target_minutes, resolution_target_minutes,
                                status, created_by_user_id, updated_by_user_id, updated_at)
      VALUES ('SLA test', ${priority}, 30, 240, ${status}, ${base.admin.id}, ${base.admin.id}, UTC_TIMESTAMP(3))
    `;
  const KEY = "sla_policies_priority_active_marker_key";

  it(
    "chặn ACTIVE trùng khi thêm và khi kích hoạt lại",
    scenario(async (tx, base) => {
      await addPolicy(tx, base, "HIGH", "ACTIVE");
      await expectRejected(addPolicy(tx, base, "HIGH", "ACTIVE"), DUPLICATE, KEY);
      await expectRejected(
        tx.$executeRaw`UPDATE sla_policies SET status = 'ACTIVE' WHERE id = ${base.slaPolicy.id}`,
        DUPLICATE,
        KEY,
      );
    }),
  );

  it(
    "cho nhiều policy INACTIVE, priority khác và thay policy đang dùng",
    scenario(async (tx, base) => {
      await addPolicy(tx, base, "HIGH", "ACTIVE");
      await addPolicy(tx, base, "HIGH", "INACTIVE");
      await addPolicy(tx, base, "LOW", "ACTIVE");
      await tx.slaPolicy.updateMany({ where: { priority: "HIGH", status: "ACTIVE" }, data: { status: "INACTIVE" } });
      await tx.slaPolicy.update({ where: { id: base.slaPolicy.id }, data: { status: "ACTIVE" } });
      expect(await tx.slaPolicy.count({ where: { createdByUserId: base.admin.id, status: "ACTIVE" } })).toBe(2);
    }),
  );
});

describe("khoảng tạm dừng SLA", () => {
  const openPause = (tx: Prisma.TransactionClient, cycleId: bigint) =>
    tx.$executeRaw`
      INSERT INTO ticket_sla_pauses (sla_cycle_id, paused_at, updated_at)
      VALUES (${cycleId}, '2026-01-05 09:00:00.000', UTC_TIMESTAMP(3))
    `;

  it(
    "chặn hai khoảng mở, cho mở lại sau khi resume",
    scenario(async (tx, base) => {
      const { resolution } = await createAcceptedTicket(tx, base);
      await openPause(tx, resolution.id);
      await expectRejected(openPause(tx, resolution.id), DUPLICATE, "ticket_sla_pauses_sla_cycle_id_open_marker_key");
      await tx.$executeRaw`UPDATE ticket_sla_pauses SET resumed_at = paused_at WHERE sla_cycle_id = ${resolution.id}`;
      await openPause(tx, resolution.id);
      expect(await tx.ticketSlaPause.count({ where: { slaCycleId: resolution.id } })).toBe(2);
    }),
  );

  it(
    "chặn resume trước thời điểm tạm dừng",
    scenario(async (tx, base) => {
      const { resolution } = await createAcceptedTicket(tx, base);
      await openPause(tx, resolution.id);
      await expectRejected(
        tx.$executeRaw`
          UPDATE ticket_sla_pauses SET resumed_at = paused_at - INTERVAL 1 SECOND
          WHERE sla_cycle_id = ${resolution.id}
        `,
        CHECK_VIOLATED,
        "ticket_sla_pauses_resume_order_chk",
      );
    }),
  );
});

describe("giá trị số phải dương", () => {
  type Ids = Record<string, bigint>;
  const columns: [table: string, column: string, constraint: string][] = [
    ["support_policies", "warranty_duration_days", "support_policies_warranty_days_chk"],
    ["sla_policies", "first_response_target_minutes", "sla_policies_first_response_target_chk"],
    ["sla_policies", "resolution_target_minutes", "sla_policies_resolution_target_chk"],
    ["tickets", "first_response_target_minutes", "tickets_first_response_target_chk"],
    ["tickets", "resolution_target_minutes", "tickets_resolution_target_chk"],
    ["ticket_intake_reviews", "proposed_first_response_target_minutes", "ticket_intake_reviews_first_response_target_chk"],
    ["ticket_intake_reviews", "proposed_resolution_target_minutes", "ticket_intake_reviews_resolution_target_chk"],
    ["ticket_sla_cycles", "cycle_number", "ticket_sla_cycles_cycle_number_chk"],
    ["ticket_sla_cycles", "target_minutes", "ticket_sla_cycles_target_minutes_chk"],
  ];

  it.each(columns)("%s.%s từ chối 0 và số âm", async (table, column, constraint) => {
    await inRollback(db.client, async (tx) => {
      const base = await seedBase(tx);
      const accepted = await createAcceptedTicket(tx, base);
      const ids: Ids = {
        support_policies: base.supportPolicy.id,
        sla_policies: base.slaPolicy.id,
        tickets: accepted.ticket.id,
        ticket_intake_reviews: accepted.review.id,
        ticket_sla_cycles: accepted.resolution.id,
      };
      // Tên bảng và cột lấy từ danh sách cố định ở trên.
      const update = (value: 0 | -1) =>
        tx.$executeRawUnsafe(`UPDATE \`${table}\` SET \`${column}\` = ${value} WHERE id = ?`, ids[table]);

      await expectRejected(update(0), CHECK_VIOLATED, constraint);
      // Cột UNSIGNED chặn số âm trước khi tới CHECK.
      await expectRejected(update(-1), OUT_OF_RANGE, column);
    });
  });

  it(
    "cho phép chính sách hỗ trợ không quy định hạn bảo hành",
    scenario(async (tx, base) => {
      const updated = await tx.supportPolicy.update({
        where: { id: base.supportPolicy.id },
        data: { warrantyDurationDays: null },
      });
      expect(updated.warrantyDurationDays).toBeNull();
    }),
  );
});

describe("trường ticket nhất quán với intake_status", () => {
  const FIELDS = "tickets_intake_fields_chk";
  const REFS = "tickets_intake_refs_chk";
  const PAIR = "ticket_intake_reviews_decision_pair_chk";

  it(
    "ticket chờ duyệt không nhận giá trị vận hành hay assignee",
    scenario(async (tx, base) => {
      const { ticket } = await createPendingTicket(tx, base);
      const set = (assignment: string, ...values: bigint[]) =>
        tx.$executeRawUnsafe(`UPDATE tickets SET ${assignment} WHERE id = ?`, ...values, ticket.id);

      await expectRejected(set("priority = 'HIGH'"), CHECK_VIOLATED, FIELDS);
      await expectRejected(set("processing_status = 'OPEN'"), CHECK_VIOLATED, FIELDS);
      await expectRejected(set("accepted_at = UTC_TIMESTAMP(3)"), CHECK_VIOLATED, FIELDS);
      await expectRejected(set("sla_policy_id = ?", base.slaPolicy.id), CHECK_VIOLATED, REFS);
      await expectRejected(set("assigned_agent_id = ?", base.agent.id), CHECK_VIOLATED, REFS);
    }),
  );

  it(
    "ticket bị từ chối không được phân công",
    scenario(async (tx, base) => {
      const { ticket } = await createPendingTicket(tx, base);
      await tx.ticket.update({ where: { id: ticket.id }, data: { intakeStatus: "REJECTED" } });
      await expectRejected(
        tx.$executeRaw`UPDATE tickets SET assigned_agent_id = ${base.agent.id} WHERE id = ${ticket.id}`,
        CHECK_VIOLATED,
        REFS,
      );
    }),
  );

  it(
    "ticket đã nhận phải đủ giá trị chính thức",
    scenario(async (tx, base) => {
      const { ticket } = await createAcceptedTicket(tx, base);
      const clear = (column: string) =>
        tx.$executeRawUnsafe(`UPDATE tickets SET \`${column}\` = NULL WHERE id = ?`, ticket.id);

      for (const column of [
        "processing_status",
        "priority",
        "first_response_target_minutes",
        "resolution_target_minutes",
        "accepted_at",
      ]) {
        await expectRejected(clear(column), CHECK_VIOLATED, FIELDS);
      }
      await expectRejected(clear("sla_policy_id"), CHECK_VIOLATED, REFS);
    }),
  );

  it(
    "người và thời điểm xét duyệt phải đi cùng nhau",
    scenario(async (tx, base) => {
      const { review } = await createPendingTicket(tx, base);
      await expectRejected(
        tx.$executeRaw`UPDATE ticket_intake_reviews SET reviewed_at = UTC_TIMESTAMP(3) WHERE id = ${review.id}`,
        CHECK_VIOLATED,
        PAIR,
      );
      await expectRejected(
        tx.$executeRaw`UPDATE ticket_intake_reviews SET reviewed_by_user_id = ${base.admin.id} WHERE id = ${review.id}`,
        CHECK_VIOLATED,
        PAIR,
      );
    }),
  );
});

describe("cột marker", () => {
  it(
    "không nhận giá trị ghi trực tiếp",
    scenario(async (tx, base) => {
      const { ticket, resolution } = await createAcceptedTicket(tx, base);
      const claim = await tx.ticketClaimRequest.create({
        data: { ticketId: ticket.id, agentId: base.agent.id, status: "PENDING", requestedAt: new Date() },
      });
      const pause = await tx.ticketSlaPause.create({ data: { slaCycleId: resolution.id, pausedAt: new Date() } });

      await expectRejected(
        tx.$executeRaw`UPDATE ticket_claim_requests SET pending_marker = NULL WHERE id = ${claim.id}`,
        GENERATED_WRITE,
        "pending_marker",
      );
      await expectRejected(
        tx.$executeRaw`UPDATE sla_policies SET active_marker = 1 WHERE id = ${base.slaPolicy.id}`,
        GENERATED_WRITE,
        "active_marker",
      );
      await expectRejected(
        tx.$executeRaw`UPDATE ticket_sla_pauses SET open_marker = NULL WHERE id = ${pause.id}`,
        GENERATED_WRITE,
        "open_marker",
      );
    }),
  );
});

describe("giữ lịch sử bằng khóa ngoại RESTRICT", () => {
  it(
    "không xóa hay đổi id của bản ghi đang được tham chiếu",
    scenario(async (tx, base) => {
      const { ticket } = await createAcceptedTicket(tx, base);
      await tx.ticketClaimRequest.create({
        data: { ticketId: ticket.id, agentId: base.agent.id, status: "PENDING", requestedAt: new Date() },
      });

      for (const user of [base.customer, base.admin, base.agent]) {
        await expectRejected(tx.$executeRaw`DELETE FROM users WHERE id = ${user.id}`, PARENT_REFERENCED);
      }
      await expectRejected(tx.$executeRaw`DELETE FROM sla_policies WHERE id = ${base.slaPolicy.id}`, PARENT_REFERENCED);
      await expectRejected(tx.$executeRaw`DELETE FROM tickets WHERE id = ${ticket.id}`, PARENT_REFERENCED);
      await expectRejected(
        tx.$executeRaw`UPDATE users SET id = id + 1000000 WHERE id = ${base.customer.id}`,
        PARENT_REFERENCED,
      );

      // Đối chứng: user chưa có tham chiếu vẫn xóa được.
      expect(await tx.$executeRaw`DELETE FROM users WHERE id = ${base.otherAgent.id}`).toBe(1);
    }),
  );

  it(
    "không nhận tham chiếu tới bản ghi không tồn tại",
    scenario(async (tx, base) => {
      await expectRejected(
        tx.$executeRaw`
          INSERT INTO ticket_claim_requests (ticket_id, agent_id, status, requested_at, updated_at)
          VALUES (999999999, ${base.agent.id}, 'PENDING', UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))
        `,
        PARENT_MISSING,
      );
    }),
  );
});

// DDL tự commit nên không rollback được. Chỉ chạy khi server đã được xác nhận là container dùng một lần.
describe.skipIf(process.env.TEST_DB_DISPOSABLE !== "1")("tài khoản app không chạy được DDL", () => {
  it.each([
    "ALTER TABLE users ADD COLUMN c08_ddl_probe INT NULL",
    "CREATE TABLE c08_ddl_probe (id INT PRIMARY KEY)",
    "DROP TABLE audit_logs",
  ])("từ chối: %s", async (statement) => {
    expect(db.disposable).toBe(true);
    await expectRejected(db.client.$executeRawUnsafe(statement), ACCESS_DENIED);
  });
});
