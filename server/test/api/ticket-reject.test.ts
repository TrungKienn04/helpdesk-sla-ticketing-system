// Mức kiểm: API trong tiến trình bằng supertest trên createApp thật (route, xác thực, vai trò, validation, service,
// mapper, error handler). Repository ticket là bản giả trong bộ nhớ ghi lại mọi lần gọi; JWT là thật.
// Chưa chạm MySQL: bản giả KHÔNG chứng minh giao dịch, khóa hàng hay rollback. Các điều đó được kiểm ở
// test/db/ticket-reject-api.test.ts (cần duyệt riêng để chạy).
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository } from "../../src/modules/auth/auth.repository.js";
import type { IntakeStatus, TicketRecord } from "../../src/modules/tickets/ticket.mapper.js";
import type { RejectionRecord, TicketOps, TicketRepository } from "../../src/modules/tickets/ticket.repository.js";
import { type Role } from "../../src/shared/auth/authenticate.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { unusedSlaRepository } from "../support/app-deps.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
});
const NOW = new Date("2026-12-06T08:00:00.000Z");
const CUSTOMER_A = "1";
const CUSTOMER_B = "2";
const AGENT = "3";
const ADMIN = "4";
const ACCOUNTS: Record<string, Role> = { [CUSTOMER_A]: "CUSTOMER", [CUSTOMER_B]: "CUSTOMER", [AGENT]: "AGENT", [ADMIN]: "ADMIN" };
const MAX_ID = "18446744073709551615";

const authRepository: AuthRepository = {
  findLoginRecordByEmail: async () => null,
  findProfileById: async () => null,
  findCredentialsById: async () => null,
  updateFullName: async () => false,
  changePassword: async () => false,
  findAccount: async (id) => {
    const role = ACCOUNTS[id];
    return role ? { id, role, status: "ACTIVE", authVersion: 0 } : null;
  },
};

interface FakeTicket {
  requesterId: string;
  intakeStatus: IntakeStatus;
}

// Mọi lời gọi ops theo thứ tự, và mọi lần ghi (chỉ recordRejection là ghi trong bản giả này).
let calls: string[];
let recorded: RejectionRecord[];
let tickets: Map<string, FakeTicket>;
let failRecording: boolean;

const rejectedRecord = (id: string, input: RejectionRecord): TicketRecord => ({
  id,
  requesterId: input.requesterId,
  assignedAgentId: null,
  subject: "Không xuất được báo cáo",
  description: "Màn hình báo cáo hiển thị lỗi khi xuất tệp.",
  intakeStatus: "REJECTED",
  processingStatus: null,
  priority: null,
  firstResponseTargetMinutes: null,
  resolutionTargetMinutes: null,
  acceptedAt: null,
  createdAt: new Date("2026-12-05T08:00:00.000Z"),
  updatedAt: input.decidedAt,
  project: { code: "PRJ-DEMO-001", name: "Dự án demo", handedOverAt: new Date("2026-11-06T08:00:00.000Z") },
  review: {
    proposedPriority: "HIGH",
    proposedFirstResponseTargetMinutes: 54,
    proposedResolutionTargetMinutes: 480,
    reviewedByUserId: input.adminId,
    reviewedAt: input.decidedAt,
    adjustmentReason: null,
    rejectionReason: input.rejectionReason,
  },
  slaCycles: [],
});

const repository: TicketRepository = {
  async inTransaction(run) {
    const ops: TicketOps = {
      async findProjectForCustomer() {
        throw new Error("Reject không được tra dự án.");
      },
      async findActiveSlaPolicy() {
        throw new Error("Reject không được tra policy SLA.");
      },
      async insertPendingTicket() {
        throw new Error("Reject không được tạo ticket.");
      },
      async rejectIfPending(ticketId) {
        calls.push("rejectIfPending");
        const ticket = tickets.get(ticketId);
        if (!ticket || ticket.intakeStatus !== "PENDING_REVIEW") return null;
        return { requesterId: ticket.requesterId };
      },
      async ticketExists(ticketId) {
        calls.push("ticketExists");
        return tickets.has(ticketId);
      },
      async recordRejection(input) {
        calls.push("recordRejection");
        if (failRecording) throw new Error("Lỗi ghi giả lập chứa chi tiết nội bộ.");
        recorded.push(input);
        return rejectedRecord(input.ticketId, input);
      },
      async lockTicketForDecision() {
        throw new Error("Reject không được khóa ticket theo đường Accept.");
      },
      async findIntakeProposal() {
        throw new Error("Reject không được đọc đề xuất theo đường Accept.");
      },
      async recordAcceptance() {
        throw new Error("Reject không được ghi kết quả Accept.");
      },
    };
    return run(ops);
  },
  async inAssignmentTransaction() {
    throw new Error("Reject không được mở giao dịch phân công.");
  },
  async inClaimTransaction() {
    throw new Error("Reject không được mở giao dịch claim.");
  },
  async findReadableFacts() {
    throw new Error("Reject không được đọc phạm vi claim.");
  },
  async findDetail() {
    calls.push("findDetail");
    return null;
  },
  async findClaimPage() {
    throw new Error("Reject không được đọc claim.");
  },
  async inProcessingTransaction() {
    throw new Error("Test này không được xử lý ticket.");
  },
  async findMessagePage() {
    throw new Error("Test này không được đọc tin nhắn.");
  },
  async findEventPage() {
    throw new Error("Test này không được đọc sự kiện.");
  },
  async findNotificationPage() {
    throw new Error("Test này không được đọc thông báo.");
  },
  async markNotificationRead() {
    throw new Error("Test này không được đánh dấu đã đọc thông báo.");
  },
  async inClaimDecisionTransaction() {
    throw new Error("Reject ticket không được quyết định claim.");
  },
  async findTicketClaimPage() {
    throw new Error("Reject không được đọc claim của ticket.");
  },
  async findPage() {
    calls.push("findPage");
    return { items: [], total: 0 };
  },
};

const app = () =>
  createApp({ authConfig: config, authRepository, slaRepository: unusedSlaRepository, ticketRepository: repository, now: () => NOW });
const bearer = async (userId: string) => `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`;

async function reject(userId: string | null, id: string, body: unknown) {
  const call = request(app()).post(`/api/v1/tickets/${id}/reject`);
  return (userId ? call.set("Authorization", await bearer(userId)) : call).send(body as object);
}

const REASON = "Vấn đề thuộc phần cứng của khách hàng.";

beforeEach(() => {
  calls = [];
  recorded = [];
  failRecording = false;
  tickets = new Map<string, FakeTicket>([
    ["104", { requesterId: CUSTOMER_A, intakeStatus: "PENDING_REVIEW" }],
    ["105", { requesterId: CUSTOMER_A, intakeStatus: "ACCEPTED" }],
    ["106", { requesterId: CUSTOMER_B, intakeStatus: "REJECTED" }],
  ]);
});

describe("POST /api/v1/tickets/{ticketId}/reject", () => {
  it("Admin từ chối ticket PENDING_REVIEW: 200, no-store và AdminTicketDetail ở REJECTED", async () => {
    const response = await reject(ADMIN, "104", { rejectionReason: REASON });

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({
      data: {
        id: "104",
        requesterId: CUSTOMER_A,
        assignedAgentId: null,
        subject: "Không xuất được báo cáo",
        intakeStatus: "REJECTED",
        processingStatus: null,
        priority: null,
        createdAt: "2026-12-05T08:00:00.000Z",
        updatedAt: "2026-12-06T08:00:00.000Z",
        description: "Màn hình báo cáo hiển thị lỗi khi xuất tệp.",
        project: { code: "PRJ-DEMO-001", name: "Dự án demo", handedOverAt: "2026-11-06T08:00:00.000Z" },
        acceptedAt: null,
        review: {
          proposed: { priority: "HIGH", firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 },
          confirmed: null,
          reviewedAt: "2026-12-06T08:00:00.000Z",
          adjustmentReason: null,
          rejectionReason: REASON,
          reviewedByUserId: ADMIN,
        },
        sla: [],
      },
    });
  });

  it("danh tính, requester và thời điểm do server quyết định, lý do được trim, thứ tự gọi đúng", async () => {
    const response = await reject(ADMIN, "104", { rejectionReason: `  ${REASON}\n` });

    expect(response.status).toBe(200);
    expect(calls).toEqual(["rejectIfPending", "recordRejection"]);
    expect(recorded).toEqual([
      { ticketId: "104", requesterId: CUSTOMER_A, adminId: ADMIN, rejectionReason: REASON, decidedAt: NOW },
    ]);
  });

  it("chấp nhận đúng 1 và đúng 1000 code point, từ chối 1001", async () => {
    expect((await reject(ADMIN, "104", { rejectionReason: "a" })).status).toBe(200);
    // 1000 code point nhưng hơn 1000 đơn vị UTF-16 (emoji ngoài BMP).
    expect((await reject(ADMIN, "104", { rejectionReason: "😀".repeat(1000) })).status).toBe(200);
    const tooLong = await reject(ADMIN, "104", { rejectionReason: "a".repeat(1001) });
    expect(tooLong.status).toBe(422);
    expect(tooLong.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("không có token: 401, repository không được gọi", async () => {
    const response = await reject(null, "104", { rejectionReason: REASON });

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("AUTH_REQUIRED");
    expect(calls).toEqual([]);
  });

  it.each([
    ["Customer sở hữu ticket", CUSTOMER_A],
    ["Customer khác", CUSTOMER_B],
    ["Agent", AGENT],
  ])("%s nhận 403 trước khi validate, kể cả khi ID và body đều sai", async (_name, userId) => {
    const valid = await reject(userId, "104", { rejectionReason: REASON });
    const invalid = await reject(userId, "abc", {});

    for (const response of [valid, invalid]) {
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("FORBIDDEN");
    }
    expect(calls).toEqual([]);
  });

  it.each(["0", "abc", "01", "-1", "1.5", "18446744073709551616"])("ID %s sai định dạng: 400 INVALID_REQUEST", async (id) => {
    const response = await reject(ADMIN, id, { rejectionReason: REASON });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
    expect(calls).toEqual([]);
  });

  it("ID sai được báo trước body sai", async () => {
    const response = await reject(ADMIN, "abc", {});

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
  });

  it.each([
    ["thiếu body", {}],
    ["thiếu trường", { reason: REASON }],
    ["rỗng", { rejectionReason: "" }],
    ["toàn khoảng trắng", { rejectionReason: " \n\t " }],
    ["sai kiểu số", { rejectionReason: 123 }],
    ["sai kiểu null", { rejectionReason: null }],
    ["quá dài", { rejectionReason: "a".repeat(1001) }],
    ["trường lạ", { rejectionReason: REASON, internalNote: "x" }],
    ["cố đặt trạng thái", { rejectionReason: REASON, intakeStatus: "ACCEPTED" }],
  ])("body %s: 422 VALIDATION_ERROR và không ghi gì", async (_name, body) => {
    const response = await reject(ADMIN, "104", body);

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(Array.isArray(response.body.error.details)).toBe(true);
    // Thông điệp lỗi không chép lại giá trị client đã gửi.
    expect(JSON.stringify(response.body)).not.toContain(REASON);
    expect(calls).toEqual([]);
  });

  it("JSON hỏng: 400 INVALID_REQUEST", async () => {
    const response = await request(app())
      .post("/api/v1/tickets/104/reject")
      .set("Authorization", await bearer(ADMIN))
      .set("Content-Type", "application/json")
      .send('{"rejectionReason":');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
    expect(calls).toEqual([]);
  });

  it("ticket không tồn tại: 404 NOT_FOUND và không ghi gì", async () => {
    for (const id of ["999", MAX_ID]) {
      const response = await reject(ADMIN, id, { rejectionReason: REASON });

      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe("NOT_FOUND");
    }
    expect(calls).toEqual(["rejectIfPending", "ticketExists", "rejectIfPending", "ticketExists"]);
    expect(recorded).toEqual([]);
  });

  it.each([
    ["ACCEPTED", "105"],
    ["REJECTED", "106"],
  ])("ticket đã %s: 409 STATE_CONFLICT và không ghi review, event hay thông báo", async (_status, id) => {
    const response = await reject(ADMIN, id, { rejectionReason: REASON });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("STATE_CONFLICT");
    expect(calls).toEqual(["rejectIfPending", "ticketExists"]);
    expect(recorded).toEqual([]);
  });

  it("lỗi bất ngờ khi ghi: 500 chung, không lộ chi tiết", async () => {
    failRecording = true;
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = await reject(ADMIN, "104", { rejectionReason: REASON });

      expect(response.status).toBe(500);
      expect(response.body.error).toMatchObject({ code: "INTERNAL_ERROR", requestId: expect.any(String) });
      expect(response.text).not.toContain("chi tiết nội bộ");
    } finally {
      logged.mockRestore();
    }
  });
});
