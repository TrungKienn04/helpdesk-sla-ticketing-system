// Mức kiểm: API trong tiến trình bằng supertest trên createApp thật (route, xác thực, vai trò, validation, service,
// mapper, error handler). Repository ticket là bản giả trong bộ nhớ ghi lại mọi lần gọi; JWT là thật.
// Các ca này dùng repository giả. Hành vi khóa hàng, cạnh tranh và rollback được kiểm trong suite MySQL.
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository } from "../../src/modules/auth/auth.repository.js";
import { MAX_DUE_AT, type SlaProposal } from "../../src/modules/sla/sla-decision.js";
import type { Priority } from "../../src/modules/sla/sla-options.js";
import type { ActiveSlaPolicy } from "../../src/modules/sla/sla.repository.js";
import type { IntakeStatus, TicketRecord } from "../../src/modules/tickets/ticket.mapper.js";
import type { AcceptanceRecord, TicketOps, TicketRepository } from "../../src/modules/tickets/ticket.repository.js";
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
const REASON = "Giữ mốc mặc định vì cần thời gian tái hiện lỗi.";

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
  // null mô phỏng ticket thiếu bản ghi xét duyệt (dữ liệu hỏng).
  proposal: SlaProposal | null;
}

const PROPOSAL: SlaProposal = { priority: "HIGH", firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 };
const HIGH_POLICY: ActiveSlaPolicy = { id: "7", priority: "HIGH", firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 };
const LOW_POLICY: ActiveSlaPolicy = { id: "8", priority: "LOW", firstResponseTargetMinutes: 120, resolutionTargetMinutes: 960 };

// Mọi lời gọi ops theo thứ tự và mọi lần ghi (chỉ recordAcceptance ghi trong bản giả này).
let calls: string[];
let accepted: AcceptanceRecord[];
let tickets: Map<string, FakeTicket>;
let policies: Map<Priority, ActiveSlaPolicy>;
let failRecording: boolean;
let loseRace: boolean;
// Đồng hồ điều khiển được. Mỗi lần đọc ghi lại số lời gọi ops đã xảy ra tại thời điểm đó (calls.length), nên biết
// được lần đọc nằm trước hay sau khi lấy được khóa. lockGrantsClockAt mô phỏng thời gian chờ khóa: khi khóa được cấp,
// đồng hồ nhảy tới mốc này.
let currentTime: Date;
let clockReads: number[];
let lockGrantsClockAt: Date | null;

const minutesAfter = (start: Date, minutes: number) => new Date(start.getTime() + minutes * 60_000);

const acceptedRecord = (input: AcceptanceRecord, proposal: SlaProposal): TicketRecord => ({
  id: input.ticketId,
  requesterId: input.requesterId,
  assignedAgentId: null,
  subject: "Không xuất được báo cáo",
  description: "Màn hình báo cáo hiển thị lỗi khi xuất tệp.",
  intakeStatus: "ACCEPTED",
  processingStatus: "OPEN",
  priority: input.priority,
  firstResponseTargetMinutes: input.firstResponseTargetMinutes,
  resolutionTargetMinutes: input.resolutionTargetMinutes,
  acceptedAt: input.acceptedAt,
  createdAt: new Date("2026-12-05T08:00:00.000Z"),
  updatedAt: input.acceptedAt,
  project: { code: "PRJ-DEMO-001", name: "Dự án demo", handedOverAt: new Date("2026-11-06T08:00:00.000Z") },
  review: {
    proposedPriority: proposal.priority,
    proposedFirstResponseTargetMinutes: proposal.firstResponseTargetMinutes,
    proposedResolutionTargetMinutes: proposal.resolutionTargetMinutes,
    reviewedByUserId: input.adminId,
    reviewedAt: input.acceptedAt,
    adjustmentReason: input.adjustmentReason,
    rejectionReason: null,
  },
  slaCycles: [
    {
      slaType: "FIRST_RESPONSE",
      status: "ACTIVE",
      targetMinutes: input.firstResponseTargetMinutes,
      startedAt: input.acceptedAt,
      dueAt: input.firstResponseDueAt,
      completedAt: null,
      breachedAt: null,
    },
    {
      slaType: "RESOLUTION",
      status: "ACTIVE",
      targetMinutes: input.resolutionTargetMinutes,
      startedAt: input.acceptedAt,
      dueAt: input.resolutionDueAt,
      completedAt: null,
      breachedAt: null,
    },
  ],
});

const repository: TicketRepository = {
  async inTransaction(run) {
    const ops: TicketOps = {
      async findProjectForCustomer() {
        throw new Error("Accept không được tra dự án.");
      },
      async findActiveSlaPolicy(priority) {
        calls.push(`findActiveSlaPolicy:${priority}`);
        return policies.get(priority) ?? null;
      },
      async insertPendingTicket() {
        throw new Error("Accept không được tạo ticket.");
      },
      async rejectIfPending() {
        throw new Error("Accept không được đi qua đường Reject.");
      },
      async ticketExists() {
        throw new Error("Accept không được đi qua đường Reject.");
      },
      async recordRejection() {
        throw new Error("Accept không được đi qua đường Reject.");
      },
      async lockTicketForDecision(ticketId) {
        calls.push("lockTicketForDecision");
        const ticket = tickets.get(ticketId);
        if (ticket && lockGrantsClockAt) currentTime = lockGrantsClockAt;
        return ticket ? { requesterId: ticket.requesterId, intakeStatus: ticket.intakeStatus } : null;
      },
      async findIntakeProposal(ticketId) {
        calls.push("findIntakeProposal");
        return tickets.get(ticketId)?.proposal ?? null;
      },
      async recordAcceptance(input) {
        calls.push("recordAcceptance");
        if (failRecording) throw new Error("Lỗi ghi giả lập chứa chi tiết nội bộ.");
        if (loseRace) return null;
        accepted.push(input);
        return acceptedRecord(input, tickets.get(input.ticketId)!.proposal!);
      },
    };
    return run(ops);
  },
  async inAssignmentTransaction() {
    throw new Error("Accept không được mở giao dịch phân công.");
  },
  async inClaimTransaction() {
    throw new Error("Accept không được mở giao dịch claim.");
  },
  async findReadableFacts() {
    throw new Error("Accept không được đọc phạm vi claim.");
  },
  async findDetail() {
    calls.push("findDetail");
    return null;
  },
  async findClaimPage() {
    throw new Error("Accept không được đọc claim.");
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
    throw new Error("Accept không được quyết định claim.");
  },
  async findTicketClaimPage() {
    throw new Error("Accept không được đọc claim của ticket.");
  },
  async findPage() {
    calls.push("findPage");
    return { items: [], total: 0 };
  },
};

const clock = () => {
  clockReads.push(calls.length);
  return currentTime;
};

const app = () =>
  createApp({ authConfig: config, authRepository, slaRepository: unusedSlaRepository, ticketRepository: repository, now: clock });
const bearer = async (userId: string) => `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`;

async function accept(userId: string | null, id: string, body: unknown) {
  const call = request(app()).post(`/api/v1/tickets/${id}/accept`);
  return (userId ? call.set("Authorization", await bearer(userId)) : call).send(body as object);
}

const WRITE_ORDER = ["lockTicketForDecision", "findIntakeProposal", "findActiveSlaPolicy:HIGH", "recordAcceptance"];

beforeEach(() => {
  calls = [];
  accepted = [];
  failRecording = false;
  loseRace = false;
  currentTime = NOW;
  clockReads = [];
  lockGrantsClockAt = null;
  policies = new Map<Priority, ActiveSlaPolicy>([
    ["HIGH", HIGH_POLICY],
    ["LOW", LOW_POLICY],
  ]);
  tickets = new Map<string, FakeTicket>([
    ["104", { requesterId: CUSTOMER_A, intakeStatus: "PENDING_REVIEW", proposal: PROPOSAL }],
    ["105", { requesterId: CUSTOMER_A, intakeStatus: "ACCEPTED", proposal: PROPOSAL }],
    ["106", { requesterId: CUSTOMER_B, intakeStatus: "REJECTED", proposal: PROPOSAL }],
    ["107", { requesterId: CUSTOMER_A, intakeStatus: "PENDING_REVIEW", proposal: null }],
  ]);
});

describe("POST /api/v1/tickets/{ticketId}/accept: thành công", () => {
  it("PROPOSED giữ đề xuất: 200, no-store, AdminTicketDetail ACCEPTED/OPEN với hai SLA chung thời điểm", async () => {
    const response = await accept(ADMIN, "104", { priority: "HIGH", slaDecision: "PROPOSED" });

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({
      data: {
        id: "104",
        requesterId: CUSTOMER_A,
        assignedAgentId: null,
        subject: "Không xuất được báo cáo",
        intakeStatus: "ACCEPTED",
        processingStatus: "OPEN",
        priority: "HIGH",
        createdAt: "2026-12-05T08:00:00.000Z",
        updatedAt: "2026-12-06T08:00:00.000Z",
        description: "Màn hình báo cáo hiển thị lỗi khi xuất tệp.",
        project: { code: "PRJ-DEMO-001", name: "Dự án demo", handedOverAt: "2026-11-06T08:00:00.000Z" },
        acceptedAt: "2026-12-06T08:00:00.000Z",
        review: {
          proposed: { priority: "HIGH", firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 },
          confirmed: { priority: "HIGH", firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 },
          reviewedAt: "2026-12-06T08:00:00.000Z",
          adjustmentReason: null,
          rejectionReason: null,
          reviewedByUserId: ADMIN,
        },
        sla: [
          {
            type: "FIRST_RESPONSE",
            status: "ACTIVE",
            targetMinutes: 54,
            startedAt: "2026-12-06T08:00:00.000Z",
            dueAt: "2026-12-06T08:54:00.000Z",
            completedAt: null,
            breachedAt: null,
          },
          {
            type: "RESOLUTION",
            status: "ACTIVE",
            targetMinutes: 480,
            startedAt: "2026-12-06T08:00:00.000Z",
            dueAt: "2026-12-06T16:00:00.000Z",
            completedAt: null,
            breachedAt: null,
          },
        ],
      },
    });
  });

  it("thứ tự gọi: khóa ticket → đề xuất → policy → ghi. Danh tính, requester và thời điểm do server quyết định", async () => {
    const response = await accept(ADMIN, "104", { priority: "HIGH", slaDecision: "PROPOSED" });

    expect(response.status).toBe(200);
    expect(calls).toEqual(WRITE_ORDER);
    expect(accepted).toHaveLength(1);
    const [record] = accepted;
    expect(record).toMatchObject({
      ticketId: "104",
      requesterId: CUSTOMER_A,
      adminId: ADMIN,
      priority: "HIGH",
      slaPolicyId: "7",
      firstResponseTargetMinutes: 54,
      resolutionTargetMinutes: 480,
      adjustmentReason: null,
    });
    expect(record!.messages.eventType).toBe("INTAKE_ACCEPTED");
  });

  it("một acceptedAt duy nhất cho hai hạn và nền của event, notification", async () => {
    await accept(ADMIN, "104", { priority: "HIGH", slaDecision: "PROPOSED" });

    const [record] = accepted;
    expect(record!.acceptedAt).toEqual(NOW);
    expect(record!.firstResponseDueAt).toEqual(minutesAfter(NOW, 54));
    expect(record!.resolutionDueAt).toEqual(minutesAfter(NOW, 480));
    expect(record!.messages.notification.body).toContain(NOW.toISOString());
    expect(record!.messages.notification.payload).toMatchObject({ decidedAt: NOW.toISOString() });
  });

  // [mô tả, đề xuất gốc, body, mốc chính thức, có điều chỉnh, policy id]
  it.each<[string, SlaProposal, object, [number, number], boolean, string]>([
    [
      "PROPOSED còn hợp lệ",
      PROPOSAL,
      { priority: "HIGH", slaDecision: "PROPOSED" },
      [54, 480],
      false,
      "7",
    ],
    [
      "PROPOSED nhưng chỉ First Response hết hợp lệ: thay CẢ cặp bằng mặc định",
      { ...PROPOSAL, firstResponseTargetMinutes: 47 },
      { priority: "HIGH", slaDecision: "PROPOSED", adjustmentReason: REASON },
      [60, 480],
      true,
      "7",
    ],
    [
      "PROPOSED nhưng chỉ Resolution hết hợp lệ: First Response còn hợp lệ vẫn bị thay",
      { ...PROPOSAL, resolutionTargetMinutes: 1000 },
      { priority: "HIGH", slaDecision: "PROPOSED", adjustmentReason: REASON },
      [60, 480],
      true,
      "7",
    ],
    [
      "PROPOSED nhưng đổi Priority",
      PROPOSAL,
      { priority: "LOW", slaDecision: "PROPOSED", adjustmentReason: REASON },
      [120, 960],
      true,
      "8",
    ],
    [
      "DEFAULT khác đề xuất",
      PROPOSAL,
      { priority: "HIGH", slaDecision: "DEFAULT", adjustmentReason: REASON },
      [60, 480],
      true,
      "7",
    ],
    [
      "DEFAULT trùng đúng hai số phút đề xuất, cùng Priority: không điều chỉnh, không cần lý do",
      { ...PROPOSAL, firstResponseTargetMinutes: 60 },
      { priority: "HIGH", slaDecision: "DEFAULT" },
      [60, 480],
      false,
      "7",
    ],
    [
      "DEFAULT đổi Priority",
      PROPOSAL,
      { priority: "LOW", slaDecision: "DEFAULT", adjustmentReason: REASON },
      [120, 960],
      true,
      "8",
    ],
  ])("%s", async (_name, proposal, body, [first, resolution], adjusted, policyId) => {
    tickets.set("104", { requesterId: CUSTOMER_A, intakeStatus: "PENDING_REVIEW", proposal });
    const response = await accept(ADMIN, "104", body);

    expect(response.status).toBe(200);
    const [record] = accepted;
    expect(record).toMatchObject({
      firstResponseTargetMinutes: first,
      resolutionTargetMinutes: resolution,
      slaPolicyId: policyId,
      adjustmentReason: adjusted ? REASON : null,
    });
    expect(record!.messages.eventType).toBe(adjusted ? "INTAKE_ADJUSTED" : "INTAKE_ACCEPTED");
    expect(record!.firstResponseDueAt).toEqual(minutesAfter(NOW, first));
    expect(record!.resolutionDueAt).toEqual(minutesAfter(NOW, resolution));
    // Giá trị API trả về là giá trị thực tế đã áp dụng, đề xuất gốc giữ nguyên.
    expect(response.body.data.review.confirmed).toMatchObject({
      priority: (body as { priority: string }).priority,
      firstResponseTargetMinutes: first,
      resolutionTargetMinutes: resolution,
    });
    expect(response.body.data.review.proposed).toEqual({
      priority: proposal.priority,
      firstResponseTargetMinutes: proposal.firstResponseTargetMinutes,
      resolutionTargetMinutes: proposal.resolutionTargetMinutes,
    });
  });

  it("thông báo khi có điều chỉnh nêu đề xuất, giá trị chính thức và lý do (đã trim), không có tên Admin", async () => {
    await accept(ADMIN, "104", { priority: "HIGH", slaDecision: "DEFAULT", adjustmentReason: `  ${REASON}\n` });

    const { notification } = accepted[0]!.messages;
    expect(notification.body).toContain("First Response: đề xuất 54 phút, chính thức 60 phút.");
    expect(notification.body).toContain(`Lý do: ${REASON}`);
    expect(notification.body).not.toContain("  ");
    expect(JSON.stringify(notification)).not.toMatch(/adminId|reviewedBy/);
  });

  it("lý do đúng 4000 code point được nhận (emoji ngoài BMP tính 1), 4001 bị từ chối", async () => {
    const ok = await accept(ADMIN, "104", { priority: "HIGH", slaDecision: "DEFAULT", adjustmentReason: "😀".repeat(4000) });
    expect(ok.status).toBe(200);

    const tooLong = await accept(ADMIN, "104", { priority: "HIGH", slaDecision: "DEFAULT", adjustmentReason: "a".repeat(4001) });
    expect(tooLong.status).toBe(422);
    expect(tooLong.body.error.code).toBe("VALIDATION_ERROR");
    expect(tooLong.body.error.details).toEqual([{ field: "adjustmentReason", message: expect.any(String) }]);
  });
});

describe("POST /api/v1/tickets/{ticketId}/accept: lỗi nghiệp vụ trước khi ghi", () => {
  it("điều chỉnh mà thiếu lý do: 422 tại adjustmentReason, không ghi gì", async () => {
    const response = await accept(ADMIN, "104", { priority: "HIGH", slaDecision: "DEFAULT" });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(response.body.error.details).toEqual([{ field: "adjustmentReason", message: expect.any(String) }]);
    expect(calls).toEqual(["lockTicketForDecision", "findIntakeProposal", "findActiveSlaPolicy:HIGH"]);
    expect(accepted).toEqual([]);
  });

  it("đề xuất cũ hết hợp lệ mà client gửi PROPOSED không lý do: 422 tại adjustmentReason", async () => {
    tickets.set("104", { requesterId: CUSTOMER_A, intakeStatus: "PENDING_REVIEW", proposal: { ...PROPOSAL, firstResponseTargetMinutes: 47 } });
    const response = await accept(ADMIN, "104", { priority: "HIGH", slaDecision: "PROPOSED" });

    expect(response.status).toBe(422);
    expect(response.body.error.details).toEqual([{ field: "adjustmentReason", message: expect.any(String) }]);
    expect(accepted).toEqual([]);
  });

  it.each([
    ["PROPOSED giữ đề xuất", { priority: "HIGH", slaDecision: "PROPOSED", adjustmentReason: REASON }, undefined],
    [
      "DEFAULT trùng đúng đề xuất",
      { priority: "HIGH", slaDecision: "DEFAULT", adjustmentReason: REASON },
      { ...PROPOSAL, firstResponseTargetMinutes: 60 },
    ],
  ])("không có điều chỉnh mà gửi lý do (%s): 422 tại adjustmentReason, không ghi gì", async (_name, body, proposal) => {
    if (proposal) tickets.set("104", { requesterId: CUSTOMER_A, intakeStatus: "PENDING_REVIEW", proposal });
    const response = await accept(ADMIN, "104", body);

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(response.body.error.details).toEqual([{ field: "adjustmentReason", message: expect.any(String) }]);
    expect(accepted).toEqual([]);
  });

  it.each([
    ["đổi sang Priority chưa có policy", { priority: "URGENT", slaDecision: "DEFAULT", adjustmentReason: REASON }, "URGENT"],
    ["giữ Priority nhưng policy ACTIVE đã mất", { priority: "HIGH", slaDecision: "PROPOSED" }, "HIGH"],
  ])("thiếu policy ACTIVE (%s): 422 VALIDATION_ERROR tại priority, ticket không bị ghi", async (_name, body, priority) => {
    if (priority === "HIGH") policies.delete("HIGH");
    const response = await accept(ADMIN, "104", body);

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(response.body.error.details).toEqual([{ field: "priority", message: expect.any(String) }]);
    expect(calls).toEqual(["lockTicketForDecision", "findIntakeProposal", `findActiveSlaPolicy:${priority}`]);
    expect(accepted).toEqual([]);
  });

  it("thiếu policy được báo trước lỗi thiếu lý do", async () => {
    const response = await accept(ADMIN, "104", { priority: "URGENT", slaDecision: "DEFAULT" });

    expect(response.status).toBe(422);
    expect(response.body.error.details).toEqual([{ field: "priority", message: expect.any(String) }]);
  });

  // NOW có phần mili giây bằng 0 nên hạn đúng giới hạn tính chính xác theo số phút nguyên.
  const exactMinutes = Math.floor((MAX_DUE_AT.getTime() - NOW.getTime()) / 60_000);

  it("hạn Resolution đúng giới hạn DATETIME(3): chấp nhận", async () => {
    policies.set("HIGH", { ...HIGH_POLICY, firstResponseTargetMinutes: 60, resolutionTargetMinutes: exactMinutes });
    const response = await accept(ADMIN, "104", { priority: "HIGH", slaDecision: "DEFAULT", adjustmentReason: REASON });

    expect(response.status).toBe(200);
    expect(accepted[0]!.resolutionDueAt.getTime()).toBeLessThanOrEqual(MAX_DUE_AT.getTime());
    expect(accepted[0]!.resolutionDueAt).toEqual(minutesAfter(NOW, exactMinutes));
  });

  it.each([
    ["Resolution", { firstResponseTargetMinutes: 60, resolutionTargetMinutes: exactMinutes + 1 }],
    ["First Response", { firstResponseTargetMinutes: exactMinutes + 1, resolutionTargetMinutes: 480 }],
  ])("hạn %s vượt giới hạn DATETIME(3) một phút: 422 tại priority, không ghi gì", async (_name, targets) => {
    policies.set("HIGH", { ...HIGH_POLICY, ...targets });
    const response = await accept(ADMIN, "104", { priority: "HIGH", slaDecision: "DEFAULT", adjustmentReason: REASON });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(response.body.error.details).toEqual([{ field: "priority", message: expect.any(String) }]);
    expect(accepted).toEqual([]);
  });

  it("ticket không tồn tại: 404 NOT_FOUND, chưa đọc policy và không ghi gì", async () => {
    for (const id of ["999", MAX_ID]) {
      const response = await accept(ADMIN, id, { priority: "HIGH", slaDecision: "PROPOSED" });

      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe("NOT_FOUND");
    }
    expect(calls).toEqual(["lockTicketForDecision", "lockTicketForDecision"]);
    expect(accepted).toEqual([]);
  });

  it.each([
    ["ACCEPTED", "105"],
    ["REJECTED", "106"],
  ])("ticket đã %s: 409 STATE_CONFLICT trước mọi kiểm tra policy và lý do", async (_status, id) => {
    // Body thiếu lý do và Priority không có policy: nếu trạng thái không được xét trước sẽ ra 422.
    const response = await accept(ADMIN, id, { priority: "URGENT", slaDecision: "DEFAULT" });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("STATE_CONFLICT");
    expect(calls).toEqual(["lockTicketForDecision"]);
    expect(accepted).toEqual([]);
  });

  it("cập nhật có điều kiện không khớp dòng nào (thua cạnh tranh): 409 và không trả dữ liệu ghi dở", async () => {
    loseRace = true;
    const response = await accept(ADMIN, "104", { priority: "HIGH", slaDecision: "PROPOSED" });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("STATE_CONFLICT");
    expect(calls).toEqual(WRITE_ORDER);
    expect(accepted).toEqual([]);
  });

  it("thiếu bản ghi xét duyệt (dữ liệu hỏng): 500 chung, không lộ chi tiết", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = await accept(ADMIN, "107", { priority: "HIGH", slaDecision: "PROPOSED" });

      expect(response.status).toBe(500);
      expect(response.body.error).toMatchObject({ code: "INTERNAL_ERROR", requestId: expect.any(String) });
      expect(response.text).not.toContain("bản ghi xét duyệt");
      expect(accepted).toEqual([]);
    } finally {
      logged.mockRestore();
    }
  });

  it("lỗi bất ngờ khi ghi: 500 chung, không lộ chi tiết, không có kết quả thành công", async () => {
    failRecording = true;
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = await accept(ADMIN, "104", { priority: "HIGH", slaDecision: "PROPOSED" });

      expect(response.status).toBe(500);
      expect(response.body.error).toMatchObject({ code: "INTERNAL_ERROR", requestId: expect.any(String) });
      expect(response.text).not.toContain("chi tiết nội bộ");
      expect(response.body.data).toBeUndefined();
      expect(accepted).toEqual([]);
    } finally {
      logged.mockRestore();
    }
  });
});

describe("POST /api/v1/tickets/{ticketId}/accept: xác thực, vai trò, input", () => {
  const valid = { priority: "HIGH", slaDecision: "PROPOSED" };

  it("không có token: 401, repository không được gọi", async () => {
    const response = await accept(null, "104", valid);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("AUTH_REQUIRED");
    expect(calls).toEqual([]);
  });

  it.each([
    ["Customer sở hữu ticket", CUSTOMER_A],
    ["Customer khác", CUSTOMER_B],
    ["Agent", AGENT],
  ])("%s nhận 403 trước khi validate, kể cả khi ID và body đều sai", async (_name, userId) => {
    const validRequest = await accept(userId, "104", valid);
    const invalidRequest = await accept(userId, "abc", {});

    for (const response of [validRequest, invalidRequest]) {
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("FORBIDDEN");
    }
    expect(calls).toEqual([]);
    expect(accepted).toEqual([]);
  });

  it.each(["0", "abc", "01", "-1", "1.5", "18446744073709551616"])("ID %s sai định dạng: 400 INVALID_REQUEST", async (id) => {
    const response = await accept(ADMIN, id, valid);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
    expect(calls).toEqual([]);
  });

  it("ID sai được báo trước body sai", async () => {
    const response = await accept(ADMIN, "abc", {});

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
  });

  it.each([
    ["thiếu body", {}],
    ["thiếu priority", { slaDecision: "PROPOSED" }],
    ["thiếu slaDecision", { priority: "HIGH" }],
    ["priority sai giá trị", { priority: "CRITICAL", slaDecision: "PROPOSED" }],
    ["priority viết thường", { priority: "high", slaDecision: "PROPOSED" }],
    ["priority null", { priority: null, slaDecision: "PROPOSED" }],
    ["slaDecision sai giá trị", { priority: "HIGH", slaDecision: "CUSTOM" }],
    ["slaDecision viết thường", { priority: "HIGH", slaDecision: "default" }],
    ["lý do rỗng", { ...valid, adjustmentReason: "" }],
    ["lý do toàn khoảng trắng", { ...valid, adjustmentReason: " \n\t " }],
    ["lý do sai kiểu số", { ...valid, adjustmentReason: 123 }],
    ["lý do null", { ...valid, adjustmentReason: null }],
    ["lý do quá dài", { ...valid, adjustmentReason: "a".repeat(4001) }],
    ["trường lạ", { ...valid, firstResponseTargetMinutes: 30 }],
    ["cố đặt trạng thái", { ...valid, intakeStatus: "ACCEPTED" }],
    ["cố đặt người duyệt", { ...valid, reviewedByUserId: "1" }],
  ])("body %s: 422 VALIDATION_ERROR và không đụng repository", async (_name, body) => {
    const response = await accept(ADMIN, "104", body);

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(Array.isArray(response.body.error.details)).toBe(true);
    expect(calls).toEqual([]);
  });

  it("thông điệp lỗi validate không chép lại giá trị client đã gửi", async () => {
    const secret = "gia-tri-bi-mat-khong-duoc-lap-lai";
    const response = await accept(ADMIN, "104", { ...valid, adjustmentReason: 123, extra: secret });

    expect(response.status).toBe(422);
    expect(JSON.stringify(response.body)).not.toContain(secret);
  });

  it("JSON hỏng: 400 INVALID_REQUEST", async () => {
    const response = await request(app())
      .post("/api/v1/tickets/104/accept")
      .set("Authorization", await bearer(ADMIN))
      .set("Content-Type", "application/json")
      .send('{"priority":');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
    expect(calls).toEqual([]);
  });
});

describe("POST /api/v1/tickets/{ticketId}/accept: thời điểm acceptedAt (đồng hồ điều khiển được)", () => {
  const LOCK_GRANTED_AT = new Date("2026-12-06T08:00:07.250Z");
  // Đọc đồng hồ SAU lần gọi ops đầu tiên (tức sau khi khóa). Lần đọc ở vị trí 0 là của bước xác thực.
  const readsAfterLock = () => clockReads.filter((position) => position > 0);

  it("acceptedAt được lấy đúng một lần, sau khi khóa, đề xuất và policy đã đọc xong", async () => {
    lockGrantsClockAt = LOCK_GRANTED_AT;
    const response = await accept(ADMIN, "104", { priority: "HIGH", slaDecision: "PROPOSED" });

    expect(response.status).toBe(200);
    // Lời gọi ops đã xảy ra khi đọc đồng hồ: khóa, đề xuất, policy.
    expect(readsAfterLock()).toEqual([3]);
    expect(calls).toEqual(WRITE_ORDER);
  });

  it("thời gian chờ khóa không làm lệch: mọi bản ghi dùng mốc sau khóa, không dùng mốc lúc request đến", async () => {
    lockGrantsClockAt = LOCK_GRANTED_AT;
    const response = await accept(ADMIN, "104", { priority: "HIGH", slaDecision: "PROPOSED" });

    expect(response.status).toBe(200);
    const [record] = accepted;
    expect(record!.acceptedAt).toEqual(LOCK_GRANTED_AT);
    expect(record!.acceptedAt).not.toEqual(NOW);
    expect(record!.firstResponseDueAt).toEqual(minutesAfter(LOCK_GRANTED_AT, 54));
    expect(record!.resolutionDueAt).toEqual(minutesAfter(LOCK_GRANTED_AT, 480));
    // Event và notification mang cùng mốc qua nội dung đã dựng.
    expect(record!.messages.notification.body).toContain(LOCK_GRANTED_AT.toISOString());
    expect(record!.messages.notification.payload).toMatchObject({ decidedAt: LOCK_GRANTED_AT.toISOString() });
    // Response: ticket, review và cả hai cycle cùng một mốc.
    const { data } = response.body;
    expect(data.acceptedAt).toBe(LOCK_GRANTED_AT.toISOString());
    expect(data.updatedAt).toBe(LOCK_GRANTED_AT.toISOString());
    expect(data.review.reviewedAt).toBe(LOCK_GRANTED_AT.toISOString());
    expect(data.sla.map((cycle: { startedAt: string }) => cycle.startedAt)).toEqual([
      LOCK_GRANTED_AT.toISOString(),
      LOCK_GRANTED_AT.toISOString(),
    ]);
    expect(data.sla.map((cycle: { dueAt: string }) => cycle.dueAt)).toEqual([
      minutesAfter(LOCK_GRANTED_AT, 54).toISOString(),
      minutesAfter(LOCK_GRANTED_AT, 480).toISOString(),
    ]);
  });

  it.each([
    ["ticket không tồn tại (404)", "999", { priority: "HIGH", slaDecision: "PROPOSED" }],
    ["ticket đã ACCEPTED (409)", "105", { priority: "HIGH", slaDecision: "PROPOSED" }],
    ["thiếu policy ACTIVE (422)", "104", { priority: "URGENT", slaDecision: "DEFAULT", adjustmentReason: REASON }],
    ["thiếu lý do (422)", "104", { priority: "HIGH", slaDecision: "DEFAULT" }],
    ["thừa lý do (422)", "104", { priority: "HIGH", slaDecision: "PROPOSED", adjustmentReason: REASON }],
  ])("chưa đọc đồng hồ sau khóa khi bị từ chối vì %s", async (_name, id, body) => {
    lockGrantsClockAt = LOCK_GRANTED_AT;
    const response = await accept(ADMIN, id, body);

    expect([404, 409, 422]).toContain(response.status);
    expect(readsAfterLock()).toEqual([]);
    expect(accepted).toEqual([]);
  });
});
