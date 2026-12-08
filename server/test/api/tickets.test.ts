// Mức kiểm: API trong tiến trình bằng supertest trên createApp thật (route, xác thực, vai trò, validation, service,
// mapper, error handler). Repository ticket là bản giả trong bộ nhớ ghi lại mọi lần gọi; JWT là thật.
// Chưa chạm MySQL thật: giao dịch, ràng buộc và rollback được kiểm ở test/db/tickets-api.test.ts và cần duyệt riêng.
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository } from "../../src/modules/auth/auth.repository.js";
import type { ActiveSlaPolicy } from "../../src/modules/sla/sla.repository.js";
import type { Priority } from "../../src/modules/sla/sla-options.js";
import type { TicketRecord } from "../../src/modules/tickets/ticket.mapper.js";
import type {
  NewPendingTicket,
  ProjectForCustomer,
  TicketDetailScope,
  TicketOps,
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
const DAY_MS = 24 * 60 * 60 * 1000;
const CUSTOMER_A = "1";
const CUSTOMER_B = "2";
const AGENT = "3";
const ADMIN = "4";
const ACCOUNTS: Record<string, Role> = { [CUSTOMER_A]: "CUSTOMER", [CUSTOMER_B]: "CUSTOMER", [AGENT]: "AGENT", [ADMIN]: "ADMIN" };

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

const HIGH: ActiveSlaPolicy = { id: "11", priority: "HIGH", firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 };
const handedOverAt = new Date(NOW.getTime() - 30 * DAY_MS);

const project = (overrides: Partial<ProjectForCustomer> = {}): ProjectForCustomer => ({
  id: "21",
  code: "PRJ-DEMO-001",
  name: "Dự án demo",
  handedOverAt,
  supportPolicyStatus: "ACTIVE",
  warrantyDurationDays: null,
  ...overrides,
});

// Ghi lại thứ tự mọi lần gọi để kiểm thứ tự kiểm tra và việc không ghi khi bị từ chối.
let calls: string[];
let inserted: NewPendingTicket[];
let projects: Map<string, ProjectForCustomer>; // khóa: `${customerId}|${code}`
let records: Map<string, TicketRecord>;
let detailScopes: TicketDetailScope[];
let nextId: number;
let policies: Partial<Record<Priority, ActiveSlaPolicy>>;

const repository: TicketRepository = {
  async inTransaction(run) {
    const ops: TicketOps = {
      async findProjectForCustomer(code, customerId) {
        calls.push("project");
        return projects.get(`${customerId}|${code}`) ?? null;
      },
      async findActiveSlaPolicy(priority) {
        calls.push("policy");
        return policies[priority] ?? null;
      },
      async insertPendingTicket(input) {
        calls.push("insert");
        inserted.push(input);
        return pendingRecord(String(nextId++), input);
      },
      // Luồng reject được kiểm ở ticket-reject.test.ts. Ở đây chỉ để thỏa kiểu và bắt lời gọi ngoài ý muốn.
      async rejectIfPending() {
        throw new Error("Test tạo ticket không được từ chối ticket.");
      },
      async ticketExists() {
        throw new Error("Test tạo ticket không được từ chối ticket.");
      },
      async recordRejection() {
        throw new Error("Test tạo ticket không được từ chối ticket.");
      },
      // Luồng accept được kiểm ở ticket-accept.test.ts.
      async lockTicketForDecision() {
        throw new Error("Test tạo ticket không được chấp nhận ticket.");
      },
      async findIntakeProposal() {
        throw new Error("Test tạo ticket không được chấp nhận ticket.");
      },
      async recordAcceptance() {
        throw new Error("Test tạo ticket không được chấp nhận ticket.");
      },
    };
    return run(ops);
  },
  async inAssignmentTransaction() {
    throw new Error("Tạo và đọc ticket không được mở giao dịch phân công.");
  },
  async inClaimTransaction() {
    throw new Error("Tạo và đọc ticket không được mở giao dịch claim.");
  },
  async findReadableFacts() {
    throw new Error("Tạo và đọc ticket không được đọc phạm vi claim.");
  },
  async findDetail(ticketId, scope) {
    calls.push("findDetail");
    detailScopes.push(scope);
    const record = records.get(ticketId);
    // Bản giả chỉ lọc theo chủ sở hữu. Lọc phạm vi Agent được kiểm ở ticket-agent-read.test.ts (bản giả) và trên MySQL.
    return record && (scope.kind !== "REQUESTER" || record.requesterId === scope.requesterId) ? record : null;
  },
  // Danh sách được kiểm ở ticket-list.test.ts. Ở đây chỉ để thỏa kiểu và bắt lời gọi ngoài ý muốn.
  async findClaimPage() {
    throw new Error("Test ticket không được đọc danh sách claim.");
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
    throw new Error("Test ticket không được quyết định claim.");
  },
  async findTicketClaimPage() {
    throw new Error("Test ticket không được đọc claim của ticket.");
  },
  async findPage() {
    calls.push("findPage");
    return { items: [], total: 0 };
  },
};

function pendingRecord(id: string, input: NewPendingTicket): TicketRecord {
  return {
    id,
    requesterId: input.requesterId,
    assignedAgentId: null,
    subject: input.subject,
    description: input.description,
    intakeStatus: "PENDING_REVIEW",
    processingStatus: null,
    priority: null,
    firstResponseTargetMinutes: null,
    resolutionTargetMinutes: null,
    acceptedAt: null,
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
    project: { code: input.project.code, name: input.project.name, handedOverAt: input.project.handedOverAt },
    review: {
      proposedPriority: input.priority,
      proposedFirstResponseTargetMinutes: input.firstResponseTargetMinutes,
      proposedResolutionTargetMinutes: input.resolutionTargetMinutes,
      reviewedByUserId: null,
      reviewedAt: null,
      adjustmentReason: null,
      rejectionReason: null,
    },
    slaCycles: [],
  };
}

const app = () =>
  createApp({ authConfig: config, authRepository, slaRepository: unusedSlaRepository, ticketRepository: repository, now: () => NOW });
const bearer = async (userId: string) => `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`;

const validBody = {
  projectCode: "PRJ-DEMO-001",
  subject: "Không xuất được báo cáo",
  description: "Màn hình báo cáo hiển thị lỗi khi xuất tệp.",
  priority: "HIGH",
  firstResponseTargetMinutes: 54,
  resolutionTargetMinutes: 480,
};

async function post(userId: string | null, body: unknown) {
  const call = request(app()).post("/api/v1/tickets");
  return (userId ? call.set("Authorization", await bearer(userId)) : call).send(body as object);
}

async function get(userId: string | null, id: string) {
  const call = request(app()).get(`/api/v1/tickets/${id}`);
  return userId ? call.set("Authorization", await bearer(userId)) : call;
}

beforeEach(() => {
  calls = [];
  detailScopes = [];
  inserted = [];
  nextId = 104;
  policies = { HIGH };
  projects = new Map([
    [`${CUSTOMER_A}|PRJ-DEMO-001`, project()],
    [`${CUSTOMER_A}|PRJ-DEMO-003`, project({ code: "PRJ-DEMO-003", warrantyDurationDays: 90, handedOverAt: new Date(NOW.getTime() - 200 * DAY_MS) })],
    [`${CUSTOMER_B}|PRJ-DEMO-101`, project({ id: "31", code: "PRJ-DEMO-101" })],
  ]);
  records = new Map();
});

describe("POST /api/v1/tickets", () => {
  it("Customer tạo ticket: 201, Location, no-store và TicketDetail ở PENDING_REVIEW", async () => {
    const response = await post(CUSTOMER_A, validBody);

    expect(response.status).toBe(201);
    expect(response.headers.location).toBe("/api/v1/tickets/104");
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({
      data: {
        id: "104",
        subject: "Không xuất được báo cáo",
        intakeStatus: "PENDING_REVIEW",
        processingStatus: null,
        priority: null,
        createdAt: "2026-12-06T08:00:00.000Z",
        updatedAt: "2026-12-06T08:00:00.000Z",
        description: "Màn hình báo cáo hiển thị lỗi khi xuất tệp.",
        project: { code: "PRJ-DEMO-001", name: "Dự án demo", handedOverAt: "2026-11-06T08:00:00.000Z" },
        acceptedAt: null,
        review: {
          proposed: { priority: "HIGH", firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 },
          confirmed: null,
          reviewedAt: null,
          adjustmentReason: null,
          rejectionReason: null,
        },
        sla: [],
      },
    });
    expect(calls).toEqual(["project", "policy", "insert"]);
  });

  it("danh tính, dự án và mốc thời gian do server quyết định, không lấy từ body", async () => {
    await post(CUSTOMER_A, validBody);

    expect(inserted).toEqual([
      {
        project: project(),
        requesterId: CUSTOMER_A,
        subject: validBody.subject,
        description: validBody.description,
        priority: "HIGH",
        slaPolicyId: "11",
        firstResponseTargetMinutes: 54,
        resolutionTargetMinutes: 480,
        createdAt: NOW,
      },
    ]);
  });

  it("cắt khoảng trắng đầu cuối của mã dự án, tiêu đề và mô tả", async () => {
    const response = await post(CUSTOMER_A, {
      ...validBody,
      projectCode: "  PRJ-DEMO-001 ",
      subject: "  Tiêu đề  ",
      description: "\tMô tả\n",
    });

    expect(response.status).toBe(201);
    expect(response.body.data.subject).toBe("Tiêu đề");
    expect(response.body.data.description).toBe("Mô tả");
  });

  it("nhận đúng ở giới hạn: tiêu đề 200 và mô tả 4000 ký tự", async () => {
    const response = await post(CUSTOMER_A, { ...validBody, subject: "a".repeat(200), description: "b".repeat(4000) });

    expect(response.status).toBe(201);
  });

  it("hai request hợp lệ gửi riêng tạo hai ticket, không có idempotency", async () => {
    const first = await post(CUSTOMER_A, validBody);
    const second = await post(CUSTOMER_A, validBody);

    expect([first.status, second.status]).toEqual([201, 201]);
    expect([first.body.data.id, second.body.data.id]).toEqual(["104", "105"]);
    expect(inserted).toHaveLength(2);
  });

  it.each([
    ["Agent", AGENT],
    ["Admin", ADMIN],
  ])("%s bị 403 trước validation và không tra repository", async (_name, userId) => {
    const response = await post(userId, {});

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("FORBIDDEN");
    expect(calls).toEqual([]);
  });

  it("không có token trả 401 kèm WWW-Authenticate", async () => {
    const response = await post(null, validBody);

    expect(response.status).toBe(401);
    expect(response.headers["www-authenticate"]).toBe("Bearer");
    expect(calls).toEqual([]);
  });

  it.each<[string, Record<string, unknown>]>([
    ["thiếu projectCode", { projectCode: undefined }],
    ["thiếu priority", { priority: undefined }],
    ["thiếu mốc First Response", { firstResponseTargetMinutes: undefined }],
    ["mã dự án 65 ký tự", { projectCode: "P".repeat(65) }],
    ["tiêu đề chỉ có khoảng trắng", { subject: "   " }],
    ["tiêu đề 201 ký tự", { subject: "a".repeat(201) }],
    ["mô tả 4001 ký tự", { description: "b".repeat(4001) }],
    ["priority sai giá trị", { priority: "CRITICAL" }],
    ["số phút bằng 0", { firstResponseTargetMinutes: 0 }],
    ["số phút âm", { resolutionTargetMinutes: -480 }],
    ["số phút thập phân", { firstResponseTargetMinutes: 54.5 }],
    ["số phút là chuỗi", { firstResponseTargetMinutes: "54" }],
    ["trường ngoài hợp đồng requesterId", { requesterId: "2" }],
    ["trường ngoài hợp đồng projectId", { projectId: "21" }],
    ["trường ngoài hợp đồng intakeStatus", { intakeStatus: "ACCEPTED" }],
  ])("%s trả 422 VALIDATION_ERROR và không tra repository", async (_name, override) => {
    const response = await post(CUSTOMER_A, { ...validBody, ...override });

    expect(response.status).toBe(422);
    expect(response.body.error).toMatchObject({ code: "VALIDATION_ERROR", requestId: expect.any(String) });
    expect(response.body.error.details.length).toBeGreaterThan(0);
    expect(calls).toEqual([]);
  });

  it("mã không tồn tại và mã của Customer khác trả cùng status, code và message", async () => {
    const missing = await post(CUSTOMER_A, { ...validBody, projectCode: "PRJ-KHONG-CO" });
    const otherCustomers = await post(CUSTOMER_A, { ...validBody, projectCode: "PRJ-DEMO-101" });

    expect(missing.status).toBe(404);
    expect(otherCustomers.status).toBe(missing.status);
    expect(otherCustomers.body.error.code).toBe("PROJECT_CODE_INVALID");
    expect(otherCustomers.body.error.code).toBe(missing.body.error.code);
    expect(otherCustomers.body.error.message).toBe("Mã dự án không hợp lệ.");
    expect(otherCustomers.body.error.message).toBe(missing.body.error.message);
    expect(otherCustomers.body.error.details).toBeUndefined();
    expect(missing.body.error.details).toBeUndefined();
    expect(inserted).toEqual([]);
  });

  it("dùng danh tính từ token: cùng mã, Customer B không gửi được vào dự án của A", async () => {
    const response = await post(CUSTOMER_B, validBody);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("PROJECT_CODE_INVALID");
  });

  it("dự án của chính Customer nhưng hết bảo hành trả 422 PROJECT_NOT_ELIGIBLE và không tra policy", async () => {
    const response = await post(CUSTOMER_A, { ...validBody, projectCode: "PRJ-DEMO-003" });

    expect(response.status).toBe(422);
    expect(response.body.error).toMatchObject({
      code: "PROJECT_NOT_ELIGIBLE",
      message: "Dự án này hiện không đủ điều kiện hỗ trợ.",
    });
    expect(calls).toEqual(["project"]);
  });

  it("thứ tự kiểm tra: mã dự án trước, điều kiện hỗ trợ trước lựa chọn SLA", async () => {
    const badSla = { priority: "LOW", firstResponseTargetMinutes: 1, resolutionTargetMinutes: 1 };

    const unknown = await post(CUSTOMER_A, { ...validBody, ...badSla, projectCode: "PRJ-KHONG-CO" });
    const ineligible = await post(CUSTOMER_A, { ...validBody, ...badSla, projectCode: "PRJ-DEMO-003" });

    expect(unknown.body.error.code).toBe("PROJECT_CODE_INVALID");
    expect(ineligible.body.error.code).toBe("PROJECT_NOT_ELIGIBLE");
    expect(calls).toEqual(["project", "project"]);
  });

  it("Priority thiếu policy ACTIVE trả 422 SLA_OPTION_INVALID", async () => {
    const response = await post(CUSTOMER_A, { ...validBody, priority: "LOW" });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("SLA_OPTION_INVALID");
    expect(response.body.error.details).toEqual([{ field: "priority", message: expect.any(String) }]);
    expect(inserted).toEqual([]);
  });

  it.each<[string, Record<string, number>, string[]]>([
    ["First Response dưới −20% (47)", { firstResponseTargetMinutes: 47 }, ["firstResponseTargetMinutes"]],
    ["First Response trên +20% (73)", { firstResponseTargetMinutes: 73 }, ["firstResponseTargetMinutes"]],
    ["Resolution nằm giữa hai mức (481)", { resolutionTargetMinutes: 481 }, ["resolutionTargetMinutes"]],
    ["Resolution dưới −20% (383)", { resolutionTargetMinutes: 383 }, ["resolutionTargetMinutes"]],
    ["Resolution trên +20% (577)", { resolutionTargetMinutes: 577 }, ["resolutionTargetMinutes"]],
    ["cả hai mốc ngoài lựa chọn", { firstResponseTargetMinutes: 1, resolutionTargetMinutes: 1 }, ["firstResponseTargetMinutes", "resolutionTargetMinutes"]],
  ])("%s trả 422 SLA_OPTION_INVALID kèm details đúng trường", async (_name, override, fields) => {
    const response = await post(CUSTOMER_A, { ...validBody, ...override });

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("SLA_OPTION_INVALID");
    expect(response.body.error.details.map((detail: { field: string }) => detail.field)).toEqual(fields);
    expect(inserted).toEqual([]);
  });

  it.each([
    ["−9% (55)", 55],
    ["+13% (68)", 68],
    ["hai mức trùng 49 phút", 49],
    ["hai đầu −20% (48) và +20% (72)", 48],
    ["hai đầu −20% (48) và +20% (72)", 72],
  ])("First Response %s thuộc tập 41 mức của policy 60 phút nên được nhận và lưu nguyên giá trị", async (_name, minutes) => {
    const response = await post(CUSTOMER_A, { ...validBody, firstResponseTargetMinutes: minutes });

    expect(response.status).toBe(201);
    expect(response.body.data.review.proposed.firstResponseTargetMinutes).toBe(minutes);
    expect(inserted[0]?.firstResponseTargetMinutes).toBe(minutes);
  });

  it("policy đã đổi sau khi Customer tải lựa chọn: số phút cũ hết hợp lệ trả 422 và không tạo ticket", async () => {
    // Form tải khi policy là 60 phút nên 54 hợp lệ. Lúc gửi, policy ACTIVE đã là 90 phút (tập 72..108).
    policies.HIGH = { ...HIGH, id: "12", firstResponseTargetMinutes: 90 };

    const response = await post(CUSTOMER_A, validBody);

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("SLA_OPTION_INVALID");
    expect(response.body.error.details).toEqual([{ field: "firstResponseTargetMinutes", message: expect.any(String) }]);
    expect(inserted).toEqual([]);
  });

  it("policy đã đổi: số phút thuộc tập mới được nhận và ghi đúng ID policy đang dùng lúc tạo", async () => {
    policies.HIGH = { ...HIGH, id: "12", firstResponseTargetMinutes: 90 };

    const response = await post(CUSTOMER_A, { ...validBody, firstResponseTargetMinutes: 81 });

    expect(response.status).toBe(201);
    expect(inserted[0]).toMatchObject({ slaPolicyId: "12", firstResponseTargetMinutes: 81 });
  });

  it("mỗi mốc được kiểm độc lập: lấy −20% ở mốc này, +20% ở mốc kia vẫn hợp lệ", async () => {
    const response = await post(CUSTOMER_A, { ...validBody, firstResponseTargetMinutes: 48, resolutionTargetMinutes: 576 });

    expect(response.status).toBe(201);
  });
});

const acceptedRecord = (overrides: Partial<TicketRecord> = {}): TicketRecord => ({
  ...pendingRecord("200", {
    project: project(),
    requesterId: CUSTOMER_A,
    subject: "Đã duyệt",
    description: "Mô tả",
    priority: "HIGH",
    slaPolicyId: "11",
    firstResponseTargetMinutes: 54,
    resolutionTargetMinutes: 480,
    createdAt: NOW,
  }),
  intakeStatus: "ACCEPTED",
  processingStatus: "OPEN",
  priority: "URGENT" as Priority,
  firstResponseTargetMinutes: 15,
  resolutionTargetMinutes: 240,
  acceptedAt: new Date(NOW.getTime() + 60_000),
  assignedAgentId: "777",
  slaCycles: [
    {
      slaType: "FIRST_RESPONSE",
      status: "ACTIVE",
      targetMinutes: 15,
      startedAt: new Date(NOW.getTime() + 60_000),
      dueAt: new Date(NOW.getTime() + 60_000 + 15 * 60_000),
      completedAt: null,
      breachedAt: null,
    },
  ],
  ...overrides,
});

describe("GET /api/v1/tickets/{ticketId}", () => {
  it("tính trạng thái SLA hiệu lực khi quá hạn mà không ghi vào bản ghi", async () => {
    const record = acceptedRecord({
      slaCycles: [
        {
          slaType: "FIRST_RESPONSE",
          status: "ACTIVE",
          targetMinutes: 15,
          startedAt: new Date(NOW.getTime() - 16 * 60_000),
          dueAt: new Date(NOW.getTime() - 1),
          completedAt: null,
          breachedAt: null,
        },
        {
          slaType: "RESOLUTION",
          status: "ACTIVE",
          targetMinutes: 480,
          startedAt: new Date(NOW.getTime() - 480 * 60_000),
          dueAt: NOW,
          completedAt: null,
          breachedAt: null,
        },
      ],
    });
    records.set("201", record);

    const response = await get(CUSTOMER_A, "201");

    expect(response.status).toBe(200);
    expect(response.body.data.sla.map((cycle: { status: string }) => cycle.status)).toEqual(["BREACHED", "ACTIVE"]);
    expect(response.body.data.sla[0].breachedAt).toBeNull();
    expect(record.slaCycles.map((cycle) => cycle.status)).toEqual(["ACTIVE", "ACTIVE"]);
  });

  it("GET không tính Resolution đang pause là quá hạn nhưng First Response vẫn chạy khi Customer chờ", async () => {
    const record = acceptedRecord({
      processingStatus: "WAITING_FOR_CUSTOMER",
      slaCycles: [
        {
          slaType: "FIRST_RESPONSE",
          status: "ACTIVE",
          targetMinutes: 15,
          startedAt: new Date(NOW.getTime() - 16 * 60_000),
          dueAt: new Date(NOW.getTime() - 1),
          completedAt: null,
          breachedAt: null,
        },
        {
          slaType: "RESOLUTION",
          status: "PAUSED",
          targetMinutes: 480,
          startedAt: new Date(NOW.getTime() - 9 * 60 * 60_000),
          dueAt: new Date(NOW.getTime() - 60 * 60_000),
          completedAt: null,
          breachedAt: null,
        },
      ],
    });
    records.set("202", record);

    const response = await get(CUSTOMER_A, "202");

    expect(response.status).toBe(200);
    expect(response.body.data.sla.map((cycle: { status: string }) => cycle.status)).toEqual(["BREACHED", "PAUSED"]);
    expect(record.slaCycles.map((cycle) => cycle.status)).toEqual(["ACTIVE", "PAUSED"]);
    expect(record.processingStatus).toBe("WAITING_FOR_CUSTOMER");
  });

  it("Customer sở hữu đọc ticket PENDING_REVIEW: các trường vận hành đều null và không có trường nội bộ", async () => {
    const created = await post(CUSTOMER_A, validBody);
    records.set("104", pendingRecord("104", inserted[0]!));

    const response = await get(CUSTOMER_A, "104");

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({ data: created.body.data });
    expect(Object.keys(response.body.data).sort()).toEqual([
      "acceptedAt", "createdAt", "description", "id", "intakeStatus", "priority", "processingStatus",
      "project", "review", "sla", "subject", "updatedAt",
    ]);
    expect(Object.keys(response.body.data.review).sort()).toEqual([
      "adjustmentReason", "confirmed", "proposed", "rejectionReason", "reviewedAt",
    ]);
  });

  it("Customer không nhận requesterId, assignedAgentId, reviewedByUserId kể cả khi ticket đã có giá trị", async () => {
    records.set("200", acceptedRecord({ review: { ...acceptedRecord().review, reviewedByUserId: "999" } }));

    const response = await get(CUSTOMER_A, "200");

    expect(response.status).toBe(200);
    expect(response.text).not.toContain("assignedAgentId");
    expect(response.text).not.toContain("requesterId");
    expect(response.text).not.toContain("reviewedByUserId");
    expect(response.text).not.toContain("777");
    expect(response.text).not.toContain("999");
    expect(response.body.data).toMatchObject({
      intakeStatus: "ACCEPTED",
      processingStatus: "OPEN",
      priority: "URGENT",
      acceptedAt: "2026-12-06T08:01:00.000Z",
      review: {
        proposed: { priority: "HIGH", firstResponseTargetMinutes: 54, resolutionTargetMinutes: 480 },
        confirmed: { priority: "URGENT", firstResponseTargetMinutes: 15, resolutionTargetMinutes: 240 },
      },
      sla: [
        {
          type: "FIRST_RESPONSE",
          status: "ACTIVE",
          targetMinutes: 15,
          startedAt: "2026-12-06T08:01:00.000Z",
          dueAt: "2026-12-06T08:16:00.000Z",
          completedAt: null,
          breachedAt: null,
        },
      ],
    });
  });

  it("Admin nhận AdminTicketDetail có requesterId, assignedAgentId và reviewedByUserId", async () => {
    records.set("200", acceptedRecord({ review: { ...acceptedRecord().review, reviewedByUserId: "4" } }));

    const response = await get(ADMIN, "200");

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      id: "200",
      requesterId: CUSTOMER_A,
      assignedAgentId: "777",
      review: { reviewedByUserId: "4" },
    });
  });

  it("Admin đọc ticket PENDING_REVIEW với assignedAgentId và reviewedByUserId là null", async () => {
    await post(CUSTOMER_A, validBody);
    records.set("104", pendingRecord("104", inserted[0]!));

    const response = await get(ADMIN, "104");

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      requesterId: CUSTOMER_A,
      assignedAgentId: null,
      review: { reviewedByUserId: null, confirmed: null },
    });
  });

  it("Customer khác và ID không tồn tại nhận cùng 404 NOT_FOUND, chỉ khác requestId", async () => {
    records.set("200", acceptedRecord());

    const other = await get(CUSTOMER_B, "200");
    const missing = await get(CUSTOMER_B, "999");

    expect(other.status).toBe(404);
    expect(missing.status).toBe(404);
    const strip = ({ error: { requestId: _omit, ...rest } }: { error: { requestId: string } }) => rest;
    expect(strip(other.body)).toEqual(strip(missing.body));
    expect(other.body.error.code).toBe("NOT_FOUND");
  });

  it("Agent: phạm vi AGENT mang ID từ token xuống repository, ticket giao cho chính Agent nhận 200", async () => {
    records.set("200", acceptedRecord({ assignedAgentId: AGENT }));

    const response = await get(AGENT, "200");

    expect(response.status).toBe(200);
    expect(response.body.data.relation).toBe("ASSIGNED_TO_ME");
    expect(detailScopes).toEqual([{ kind: "AGENT", agentId: AGENT }]);
  });

  it("Agent: repository (giả, không lọc phạm vi) trả nhầm ticket của Agent khác thì service vẫn trả 404", async () => {
    records.set("200", acceptedRecord({ assignedAgentId: "777" }));

    const response = await get(AGENT, "200");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
    expect(response.text).not.toContain("777");
  });

  it("Customer và Admin: phạm vi gửi xuống repository không đổi so với trước (REQUESTER, ALL)", async () => {
    records.set("200", acceptedRecord());

    await get(CUSTOMER_A, "200");
    await get(ADMIN, "200");

    expect(detailScopes).toEqual([{ kind: "REQUESTER", requesterId: CUSTOMER_A }, { kind: "ALL" }]);
  });

  it("không có token trả 401", async () => {
    const response = await get(null, "200");

    expect(response.status).toBe(401);
    expect(calls).toEqual([]);
  });

  it.each(["abc", "0", "007", "-1", "1.5", "18446744073709551616"])("ID %s sai định dạng trả 400 INVALID_REQUEST", async (id) => {
    const response = await get(CUSTOMER_A, id);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
    expect(calls).toEqual([]);
  });

  it("nhận ID lớn nhất của BIGINT UNSIGNED và giữ nguyên dạng chuỗi", async () => {
    const id = "18446744073709551615";
    records.set(id, acceptedRecord({ id }));

    const response = await get(CUSTOMER_A, id);

    expect(response.status).toBe(200);
    expect(response.body.data.id).toBe(id);
  });
});
