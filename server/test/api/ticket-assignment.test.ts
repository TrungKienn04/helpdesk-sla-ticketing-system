// Mức kiểm: API trong tiến trình bằng supertest trên createApp thật (route, xác thực, vai trò, validation, service,
// error handler). Repository ticket là bản giả trong bộ nhớ ghi lại mọi lần gọi; JWT là thật.
// Chưa chạm MySQL: bản giả KHÔNG chứng minh khóa hàng, cập nhật có điều kiện, constraint hay rollback.
// Các điều đó cần test trên MySQL cô lập, xin duyệt riêng.
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository } from "../../src/modules/auth/auth.repository.js";
import type { IntakeStatus, ProcessingStatus } from "../../src/modules/tickets/ticket.mapper.js";
import type {
  AssignmentOps,
  AssignmentRecord,
  LockedAgentRow,
  TicketRepository,
} from "../../src/modules/tickets/ticket.repository.js";
import { type Role } from "../../src/shared/auth/authenticate.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { unusedSlaRepository } from "../support/app-deps.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
});
const NOW = new Date("2026-12-06T08:00:00.000Z");
// Lần gọi đồng hồ đầu tiên là của authenticate (token ký tại NOW). Lần thứ hai là của service.
const ASSIGNED_AT = new Date("2026-12-06T08:00:01.000Z");
const CUSTOMER = "1";
const AGENT_CALLER = "3";
const ADMIN = "4";
const ACCOUNTS: Record<string, Role> = { [CUSTOMER]: "CUSTOMER", [AGENT_CALLER]: "AGENT", [ADMIN]: "ADMIN" };
const MAX_ID = "18446744073709551615";
const OVER_MAX_ID = "18446744073709551616";

// Agent fixture dùng ID tách khỏi tài khoản đăng nhập để thấy rõ agentId là dữ liệu body, không phải người gọi.
const AGENT = "17";
const INACTIVE_AGENT = "18";
const CUSTOMER_AS_AGENT = "19";
const ADMIN_AS_AGENT = "20";
const MISSING_AGENT = "999";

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
  intakeStatus: IntakeStatus;
  processingStatus: ProcessingStatus | null;
  assignedAgentId: string | null;
}

const WRITES = ["assignIfUnassigned", "cancelClaims", "recordAssignment"];

// Mọi lời gọi ops theo thứ tự. `calls` rỗng nghĩa là không chạm repository.
let calls: string[];
let tickets: Map<string, FakeTicket>;
let agents: Map<string, LockedAgentRow>;
let pendingClaims: string[];
let assignInput: { ticketId: string; agentId: string; assignedAt: Date } | undefined;
let cancelInput: { claimIds: string[]; adminId: string; at: Date; reason: string } | undefined;
let recorded: AssignmentRecord[];
let assignMatches: boolean;
let cancelledOverride: number | null;
let failRecording: boolean;
let clockCalls: number;

const ops: AssignmentOps = {
  async lockTicketForAssignment(ticketId) {
    calls.push("lockTicketForAssignment");
    const ticket = tickets.get(ticketId);
    return ticket ? { ...ticket } : null;
  },
  async lockAgentForAssignment(agentId) {
    calls.push("lockAgentForAssignment");
    return agents.get(agentId) ?? null;
  },
  async assignIfUnassigned(input) {
    calls.push("assignIfUnassigned");
    assignInput = input;
    return assignMatches;
  },
  async findPendingClaimIds() {
    calls.push("findPendingClaimIds");
    return [...pendingClaims];
  },
  async cancelClaims(input) {
    calls.push("cancelClaims");
    cancelInput = input;
    return cancelledOverride ?? input.claimIds.length;
  },
  async recordAssignment(input) {
    calls.push("recordAssignment");
    if (failRecording) throw new Error("Lỗi ghi giả lập chứa chi tiết nội bộ.");
    recorded.push(input);
  },
};

const repository: TicketRepository = {
  async inTransaction() {
    throw new Error("Phân công không được dùng giao dịch của các thao tác khác.");
  },
  inAssignmentTransaction: (run) => run(ops),
  async inClaimTransaction() {
    throw new Error("Phân công không được mở giao dịch claim.");
  },
  async findReadableFacts() {
    throw new Error("Phân công không được đọc phạm vi claim.");
  },
  async findDetail() {
    throw new Error("Phân công không được đọc chi tiết ticket.");
  },
  async findClaimPage() {
    throw new Error("Phân công không được đọc danh sách claim.");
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
    throw new Error("Phân công không được quyết định claim.");
  },
  async findTicketClaimPage() {
    throw new Error("Phân công không được đọc claim của ticket.");
  },
  async findPage() {
    throw new Error("Phân công không được liệt kê ticket.");
  },
};

const clock = () => {
  clockCalls += 1;
  return clockCalls === 1 ? NOW : ASSIGNED_AT;
};
const app = () =>
  createApp({ authConfig: config, authRepository, slaRepository: unusedSlaRepository, ticketRepository: repository, now: clock });
const bearer = async (userId: string) => `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`;

async function assign(userId: string | null, id: string, body: unknown) {
  const call = request(app()).post(`/api/v1/tickets/${id}/assignment`);
  return (userId ? call.set("Authorization", await bearer(userId)) : call).send(body as object);
}

const writeCalls = () => calls.filter((name) => WRITES.includes(name));

const open = (): FakeTicket => ({ intakeStatus: "ACCEPTED", processingStatus: "OPEN", assignedAgentId: null });

beforeEach(() => {
  calls = [];
  recorded = [];
  assignInput = undefined;
  cancelInput = undefined;
  pendingClaims = [];
  assignMatches = true;
  cancelledOverride = null;
  failRecording = false;
  clockCalls = 0;
  tickets = new Map<string, FakeTicket>([
    ["104", open()],
    ["105", { ...open(), assignedAgentId: "30" }],
    ["106", { intakeStatus: "PENDING_REVIEW", processingStatus: null, assignedAgentId: null }],
    ["107", { intakeStatus: "REJECTED", processingStatus: null, assignedAgentId: null }],
    ["108", { intakeStatus: "ACCEPTED", processingStatus: "IN_PROGRESS", assignedAgentId: null }],
    ["109", { intakeStatus: "ACCEPTED", processingStatus: "IN_PROGRESS", assignedAgentId: "30" }],
  ]);
  agents = new Map<string, LockedAgentRow>([
    [AGENT, { role: "AGENT", status: "ACTIVE" }],
    [INACTIVE_AGENT, { role: "AGENT", status: "INACTIVE" }],
    [CUSTOMER_AS_AGENT, { role: "CUSTOMER", status: "ACTIVE" }],
    [ADMIN_AS_AGENT, { role: "ADMIN", status: "ACTIVE" }],
  ]);
});

describe("POST /api/v1/tickets/{ticketId}/assignment", () => {
  describe("thành công", () => {
    it("Admin gán ticket ACCEPTED/OPEN: 201 với đúng shape Assignment", async () => {
      const response = await assign(ADMIN, "104", { agentId: AGENT });

      expect(response.status).toBe(201);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toEqual({
        data: { ticketId: "104", assignedAgentId: AGENT, assignedAt: "2026-12-06T08:00:01.000Z" },
      });
    });

    it("thứ tự gọi: khóa ticket → khóa Agent → cập nhật có điều kiện → đọc claim → ghi", async () => {
      await assign(ADMIN, "104", { agentId: AGENT });

      expect(calls).toEqual([
        "lockTicketForAssignment",
        "lockAgentForAssignment",
        "assignIfUnassigned",
        "findPendingClaimIds",
        "recordAssignment",
      ]);
    });

    it("assignedAt lấy đúng một lần và dùng chung cho mọi lần ghi", async () => {
      pendingClaims = ["301"];
      await assign(ADMIN, "104", { agentId: AGENT, reason: "Agent phụ trách nhóm báo cáo." });

      // Một lần cho authenticate, một lần cho service.
      expect(clockCalls).toBe(2);
      expect(assignInput?.assignedAt).toBe(ASSIGNED_AT);
      expect(cancelInput?.at).toBe(ASSIGNED_AT);
      expect(recorded[0]?.assignedAt).toBe(ASSIGNED_AT);
    });

    it("ghi lịch sử, sự kiện TICKET_ASSIGNED và đúng một thông báo cho Agent được giao", async () => {
      await assign(ADMIN, "104", { agentId: AGENT, reason: "  Agent phụ trách nhóm báo cáo.  " });

      expect(assignInput).toEqual({ ticketId: "104", agentId: AGENT, assignedAt: ASSIGNED_AT });
      expect(recorded).toEqual([
        {
          ticketId: "104",
          agentId: AGENT,
          adminId: ADMIN,
          assignedAt: ASSIGNED_AT,
          reason: "Agent phụ trách nhóm báo cáo.",
          events: [
            {
              eventType: "TICKET_ASSIGNED",
              beforeData: { assignedAgentId: null },
              afterData: { assignedAgentId: AGENT },
              metadata: { source: "ADMIN_DIRECT_ASSIGNMENT", cancelledClaimCount: 0 },
            },
          ],
          notification: { title: "Bạn được phân công một ticket", body: "Ticket #104 đã được phân công cho bạn." },
        },
      ]);
    });

    it("không có reason thì lịch sử lưu null", async () => {
      await assign(ADMIN, "104", { agentId: AGENT });

      expect(recorded[0]?.reason).toBeNull();
    });

    it("reason của Admin chỉ nằm ở lịch sử, không lọt vào sự kiện hay thông báo", async () => {
      pendingClaims = ["301"];
      const reason = "LY-DO-NOI-BO-DUY-NHAT";
      const response = await assign(ADMIN, "104", { agentId: AGENT, reason });

      expect(response.status).toBe(201);
      const [record] = recorded;
      expect(record?.reason).toBe(reason);
      expect(JSON.stringify({ events: record?.events, notification: record?.notification })).not.toContain(reason);
      expect(JSON.stringify(response.body)).not.toContain(reason);
    });

    it("hủy mọi claim PENDING: lý do hệ thống cố định, Admin thao tác và một CLAIM_CANCELLED cho mỗi claim", async () => {
      pendingClaims = ["301", "302"];
      const response = await assign(ADMIN, "104", { agentId: AGENT, reason: "Agent phụ trách nhóm báo cáo." });

      expect(response.status).toBe(201);
      expect(cancelInput).toEqual({
        claimIds: ["301", "302"],
        adminId: ADMIN,
        at: ASSIGNED_AT,
        reason: "Ticket đã được phân công trực tiếp.",
      });
      expect(recorded[0]?.events).toEqual([
        {
          eventType: "TICKET_ASSIGNED",
          beforeData: { assignedAgentId: null },
          afterData: { assignedAgentId: AGENT },
          metadata: { source: "ADMIN_DIRECT_ASSIGNMENT", cancelledClaimCount: 2 },
        },
        {
          eventType: "CLAIM_CANCELLED",
          beforeData: { claimStatus: "PENDING" },
          afterData: { claimStatus: "CANCELLED" },
          metadata: { claimRequestId: "301" },
        },
        {
          eventType: "CLAIM_CANCELLED",
          beforeData: { claimStatus: "PENDING" },
          afterData: { claimStatus: "CANCELLED" },
          metadata: { claimRequestId: "302" },
        },
      ]);
      // Đúng một thông báo, cho Agent được giao. Claim bị hủy không tạo thông báo.
      expect(recorded[0]?.notification).toEqual({
        title: "Bạn được phân công một ticket",
        body: "Ticket #104 đã được phân công cho bạn.",
      });
    });

    it("không có claim PENDING thì không gọi cancelClaims", async () => {
      await assign(ADMIN, "104", { agentId: AGENT });

      expect(calls).not.toContain("cancelClaims");
    });

    it("reason đúng 4.000 code point (emoji tính một) được nhận", async () => {
      const response = await assign(ADMIN, "104", { agentId: AGENT, reason: "🙂".repeat(4000) });

      expect(response.status).toBe(201);
    });
  });

  describe("xác thực và vai trò", () => {
    it("thiếu token: 401 AUTH_REQUIRED, không chạm repository", async () => {
      const response = await assign(null, "104", { agentId: AGENT });

      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe("AUTH_REQUIRED");
      expect(calls).toEqual([]);
    });

    it("token sai: 401 INVALID_TOKEN, không chạm repository", async () => {
      const response = await request(app())
        .post("/api/v1/tickets/104/assignment")
        .set("Authorization", "Bearer khong-phai-jwt")
        .send({ agentId: AGENT });

      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe("INVALID_TOKEN");
      expect(calls).toEqual([]);
    });

    it.each([
      ["Customer", CUSTOMER],
      ["Agent", AGENT_CALLER],
    ])("%s: 403 FORBIDDEN, không chạm repository", async (_name, userId) => {
      const response = await assign(userId, "104", { agentId: AGENT });

      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("FORBIDDEN");
      expect(calls).toEqual([]);
    });

    it.each([
      ["Customer", CUSTOMER],
      ["Agent", AGENT_CALLER],
    ])("%s gửi ID và body sai vẫn nhận 403, quyền kiểm trước validation", async (_name, userId) => {
      const badId = await assign(userId, "abc", { agentId: AGENT });
      const badBody = await assign(userId, "104", { agentId: "abc", thuaTruong: true });

      expect(badId.status).toBe(403);
      expect(badBody.status).toBe(403);
      expect(calls).toEqual([]);
    });
  });

  describe("validation", () => {
    it.each([["abc"], ["0"], ["01"], ["-1"], ["1.5"], [OVER_MAX_ID]])("ticketId %j: 400 INVALID_REQUEST", async (id) => {
      const response = await assign(ADMIN, encodeURIComponent(id), { agentId: AGENT });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("INVALID_REQUEST");
      expect(calls).toEqual([]);
    });

    it.each([
      ["thiếu agentId", {}],
      ["agentId là số", { agentId: 17 }],
      ["agentId là null", { agentId: null }],
      ["agentId chuỗi rỗng", { agentId: "" }],
      ["agentId không phải số", { agentId: "abc" }],
      ["agentId bằng 0", { agentId: "0" }],
      ["agentId có số 0 đầu", { agentId: "017" }],
      ["agentId vượt BIGINT UNSIGNED", { agentId: OVER_MAX_ID }],
      ["trường ngoài hợp đồng", { agentId: AGENT, role: "ADMIN" }],
      ["reason là số", { agentId: AGENT, reason: 5 }],
      ["reason chỉ có khoảng trắng", { agentId: AGENT, reason: "   " }],
      ["reason 4.001 code point", { agentId: AGENT, reason: "🙂".repeat(4001) }],
    ])("body sai (%s): 422 VALIDATION_ERROR, không chạm repository", async (_name, body) => {
      const response = await assign(ADMIN, "104", body);

      expect(response.status).toBe(422);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
      expect(calls).toEqual([]);
    });

    it("không gửi body: 422 vì thiếu agentId", async () => {
      const response = await request(app())
        .post("/api/v1/tickets/104/assignment")
        .set("Authorization", await bearer(ADMIN));

      expect(response.status).toBe(422);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
      expect(calls).toEqual([]);
    });
  });

  describe("lỗi nghiệp vụ", () => {
    it("ticket không tồn tại: 404 NOT_FOUND, chỉ khóa rồi dừng", async () => {
      const response = await assign(ADMIN, MAX_ID, { agentId: AGENT });

      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe("NOT_FOUND");
      expect(calls).toEqual(["lockTicketForAssignment"]);
    });

    it("ticket đã có assignee: 409 ALREADY_ASSIGNED, không khóa Agent và không ghi", async () => {
      const response = await assign(ADMIN, "105", { agentId: AGENT });

      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("ALREADY_ASSIGNED");
      expect(calls).toEqual(["lockTicketForAssignment"]);
    });

    it("đã có assignee và đã sang IN_PROGRESS vẫn là ALREADY_ASSIGNED", async () => {
      const response = await assign(ADMIN, "109", { agentId: AGENT });

      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("ALREADY_ASSIGNED");
      expect(writeCalls()).toEqual([]);
    });

    it.each([
      ["PENDING_REVIEW", "106"],
      ["REJECTED", "107"],
      ["ACCEPTED nhưng không còn OPEN", "108"],
    ])("chưa giao nhưng sai trạng thái (%s): 409 STATE_CONFLICT, không ghi", async (_name, id) => {
      const response = await assign(ADMIN, id, { agentId: AGENT });

      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("STATE_CONFLICT");
      expect(calls).toEqual(["lockTicketForAssignment"]);
    });

    it("cập nhật có điều kiện không khớp dòng nào: 409 STATE_CONFLICT và không ghi tiếp", async () => {
      assignMatches = false;
      pendingClaims = ["301"];
      const response = await assign(ADMIN, "104", { agentId: AGENT });

      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("STATE_CONFLICT");
      expect(calls).toEqual(["lockTicketForAssignment", "lockAgentForAssignment", "assignIfUnassigned"]);
    });

    it.each([
      ["không tồn tại", MISSING_AGENT],
      ["sai role (Customer)", CUSTOMER_AS_AGENT],
      ["sai role (Admin)", ADMIN_AS_AGENT],
      ["INACTIVE", INACTIVE_AGENT],
    ])("Agent %s: 422 INVALID_AGENT, không ghi", async (_name, agentId) => {
      const response = await assign(ADMIN, "104", { agentId });

      expect(response.status).toBe(422);
      expect(response.body.error.code).toBe("INVALID_AGENT");
      expect(calls).toEqual(["lockTicketForAssignment", "lockAgentForAssignment"]);
      expect(writeCalls()).toEqual([]);
    });

    it("mọi trường hợp INVALID_AGENT trả cùng một thông báo, không lộ lý do hay giá trị đã gửi", async () => {
      const bodies = [];
      for (const agentId of [MISSING_AGENT, CUSTOMER_AS_AGENT, ADMIN_AS_AGENT, INACTIVE_AGENT]) {
        const response = await assign(ADMIN, "104", { agentId });
        const { requestId: _requestId, ...error } = response.body.error as Record<string, unknown>;
        bodies.push(error);
        expect(JSON.stringify(response.body)).not.toContain(`"${agentId}"`);
        clockCalls = 0;
      }

      expect(bodies).toHaveLength(4);
      for (const body of bodies) expect(body).toEqual(bodies[0]);
      expect(bodies[0]).toEqual({
        code: "INVALID_AGENT",
        message: "Agent được chọn không hợp lệ.",
        details: [{ field: "agentId", message: "Agent không hợp lệ." }],
      });
    });
  });

  describe("lỗi ghi", () => {
    it("lỗi ở lần ghi bắt buộc: 500 INTERNAL_ERROR đã lọc, không trả thành công", async () => {
      failRecording = true;
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const response = await assign(ADMIN, "104", { agentId: AGENT });

        expect(response.status).toBe(500);
        expect(response.body.error.code).toBe("INTERNAL_ERROR");
        expect(JSON.stringify(response.body)).not.toContain("chi tiết nội bộ");
        expect(response.body.data).toBeUndefined();
        expect(recorded).toEqual([]);
      } finally {
        logged.mockRestore();
      }
    });

    it("số claim bị hủy không khớp danh sách đã đọc: 500, dừng trước khi ghi lịch sử, sự kiện, thông báo", async () => {
      pendingClaims = ["301", "302"];
      cancelledOverride = 1;
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const response = await assign(ADMIN, "104", { agentId: AGENT });

        expect(response.status).toBe(500);
        expect(response.body.error.code).toBe("INTERNAL_ERROR");
        expect(calls).not.toContain("recordAssignment");
        expect(recorded).toEqual([]);
      } finally {
        logged.mockRestore();
      }
    });
  });
});
