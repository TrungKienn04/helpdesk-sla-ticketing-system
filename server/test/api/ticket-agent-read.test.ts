// Mức kiểm: API trong tiến trình bằng supertest trên createApp thật (route, xác thực, vai trò, validate query, service,
// mapper, error handler) cho quyền ĐỌC ticket của Agent. JWT là thật. Repository ticket là bản giả trong bộ nhớ.
//
// Giới hạn bằng chứng: bản giả lọc phạm vi bằng một hàm viết riêng trong test này. Test chứng minh được danh tính nào
// và phạm vi nào được truyền xuống repository, mapper chọn đúng trường, thứ tự 401 → 403 → 400 và hồi quy Admin/Customer.
// Test KHÔNG chứng minh điều kiện WHERE, total hay quyền đọc thật trên MySQL: các điều đó cần test riêng trên MySQL cô lập.
// Phần kiểm điều kiện Prisma ở cuối file chỉ khóa cấu trúc điều kiện, không phải bằng chứng truy vấn.
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository } from "../../src/modules/auth/auth.repository.js";
import {
  agentReadWhere,
  assignedToWhere,
  claimableWhere,
  isClaimable,
  relationOf,
  relationWhere,
} from "../../src/modules/tickets/ticket-access.js";
import type {
  IntakeStatus,
  ProcessingStatus,
  TicketRecord,
  TicketSummaryRecord,
} from "../../src/modules/tickets/ticket.mapper.js";
import type {
  TicketDetailScope,
  TicketListQuery,
  TicketListScope,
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
const CUSTOMER = "1";
const AGENT_A = "3";
const ADMIN = "4";
const AGENT_B = "5";
const MAX_ID = "18446744073709551615";
const ACCOUNTS: Record<string, Role> = {
  [CUSTOMER]: "CUSTOMER",
  [AGENT_A]: "AGENT",
  [ADMIN]: "ADMIN",
  [AGENT_B]: "AGENT",
};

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

interface Seed {
  id: string;
  label: string;
  intake: IntakeStatus;
  processing: ProcessingStatus | null;
  assignedTo: string | null;
}

// Mười một ticket phủ mọi nhóm: ứng viên, ticket của A ở cả năm trạng thái, ticket của B, và các ticket ngoài phạm vi.
const SEEDS: Seed[] = [
  { id: "101", label: "ứng viên", intake: "ACCEPTED", processing: "OPEN", assignedTo: null },
  { id: "102", label: "của A, OPEN", intake: "ACCEPTED", processing: "OPEN", assignedTo: AGENT_A },
  { id: "103", label: "của A, IN_PROGRESS", intake: "ACCEPTED", processing: "IN_PROGRESS", assignedTo: AGENT_A },
  { id: "104", label: "của A, WAITING_FOR_CUSTOMER", intake: "ACCEPTED", processing: "WAITING_FOR_CUSTOMER", assignedTo: AGENT_A },
  { id: "105", label: "của A, RESOLVED", intake: "ACCEPTED", processing: "RESOLVED", assignedTo: AGENT_A },
  { id: "106", label: "của A, CLOSED", intake: "ACCEPTED", processing: "CLOSED", assignedTo: AGENT_A },
  { id: "107", label: "của B, IN_PROGRESS", intake: "ACCEPTED", processing: "IN_PROGRESS", assignedTo: AGENT_B },
  { id: "108", label: "PENDING_REVIEW", intake: "PENDING_REVIEW", processing: null, assignedTo: null },
  { id: "109", label: "REJECTED", intake: "REJECTED", processing: null, assignedTo: null },
  { id: "110", label: "chưa giao nhưng không còn OPEN", intake: "ACCEPTED", processing: "IN_PROGRESS", assignedTo: null },
  { id: "111", label: "của B, OPEN", intake: "ACCEPTED", processing: "OPEN", assignedTo: AGENT_B },
];

function recordOf(seed: Seed): TicketRecord {
  const accepted = seed.intake === "ACCEPTED";
  return {
    id: seed.id,
    requesterId: CUSTOMER,
    assignedAgentId: seed.assignedTo,
    subject: `Ticket ${seed.id}`,
    description: `Mô tả ${seed.id}`,
    intakeStatus: seed.intake,
    processingStatus: seed.processing,
    priority: accepted ? "HIGH" : null,
    firstResponseTargetMinutes: accepted ? 60 : null,
    resolutionTargetMinutes: accepted ? 480 : null,
    acceptedAt: accepted ? new Date("2026-12-05T09:00:00.000Z") : null,
    createdAt: new Date("2026-12-05T08:00:00.000Z"),
    updatedAt: new Date("2026-12-05T10:00:00.000Z"),
    project: { code: "PRJ-NOI-BO", name: "Dự án nội bộ", handedOverAt: new Date("2026-11-01T00:00:00.000Z") },
    review: {
      proposedPriority: "HIGH",
      proposedFirstResponseTargetMinutes: 60,
      proposedResolutionTargetMinutes: 480,
      reviewedByUserId: accepted ? ADMIN : null,
      reviewedAt: accepted ? new Date("2026-12-05T09:00:00.000Z") : null,
      adjustmentReason: null,
      rejectionReason: seed.intake === "REJECTED" ? "Lý do từ chối nội bộ" : null,
    },
    slaCycles: [],
  };
}

const summaryOf = (record: TicketRecord): TicketSummaryRecord => ({
  id: record.id,
  assignedAgentId: record.assignedAgentId,
  subject: record.subject,
  intakeStatus: record.intakeStatus,
  processingStatus: record.processingStatus,
  priority: record.priority,
  createdAt: record.createdAt,
  updatedAt: record.updatedAt,
});

// Hàm lọc của bản giả, viết độc lập với ticket-access.ts để test không lặp lại chính logic đang kiểm.
const visibleToAgent = (record: TicketRecord, agentId: string) =>
  record.assignedAgentId === agentId ||
  (record.intakeStatus === "ACCEPTED" && record.processingStatus === "OPEN" && record.assignedAgentId === null);

let dataset: TicketRecord[];
let listCalls: { scope: TicketListScope; query: TicketListQuery }[];
let detailCalls: { ticketId: string; scope: TicketDetailScope }[];
let writeCalls: string[];
// true: bản giả bỏ qua phạm vi và trả mọi bản ghi, để kiểm lớp phòng thủ ở service và mapper.
let ignoreScope: boolean;

const repository: TicketRepository = {
  async inTransaction() {
    writeCalls.push("inTransaction");
    throw new Error("Đọc ticket không được mở giao dịch ghi.");
  },
  async inAssignmentTransaction() {
    writeCalls.push("inAssignmentTransaction");
    throw new Error("Đọc ticket không được mở giao dịch phân công.");
  },
  async inClaimTransaction() {
    writeCalls.push("inClaimTransaction");
    throw new Error("Đọc ticket không được mở giao dịch claim.");
  },
  async findReadableFacts() {
    writeCalls.push("findReadableFacts");
    throw new Error("Đọc ticket không được đọc phạm vi claim.");
  },
  async findDetail(ticketId, scope) {
    detailCalls.push({ ticketId, scope });
    const record = dataset.find((item) => item.id === ticketId);
    if (!record) return null;
    if (scope.kind === "REQUESTER" && record.requesterId !== scope.requesterId) return null;
    if (scope.kind === "AGENT" && !ignoreScope && !visibleToAgent(record, scope.agentId)) return null;
    return record;
  },
  async findClaimPage() {
    throw new Error("Đọc ticket của Agent không được đọc danh sách claim.");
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
    writeCalls.push("inClaimDecisionTransaction");
    throw new Error("Đọc ticket của Agent không được quyết định claim.");
  },
  async findTicketClaimPage() {
    throw new Error("Đọc ticket của Agent không được đọc claim của ticket.");
  },
  async findPage(scope, query) {
    listCalls.push({ scope, query });
    let rows = dataset;
    if (scope.kind === "AGENT" && !ignoreScope) rows = rows.filter((item) => visibleToAgent(item, scope.agentId));
    if (scope.kind === "AGENT" && query.relation === "CANDIDATE") rows = rows.filter((item) => item.assignedAgentId === null);
    if (scope.kind === "AGENT" && query.relation === "ASSIGNED_TO_ME") {
      rows = rows.filter((item) => item.assignedAgentId === scope.agentId);
    }
    if (query.intakeStatus) rows = rows.filter((item) => item.intakeStatus === query.intakeStatus);
    if (query.processingStatus) rows = rows.filter((item) => item.processingStatus === query.processingStatus);
    if (query.priority) rows = rows.filter((item) => item.priority === query.priority);
    return { items: rows.map(summaryOf), total: rows.length };
  },
};

const app = () =>
  createApp({ authConfig: config, authRepository, slaRepository: unusedSlaRepository, ticketRepository: repository, now: () => NOW });
const bearer = async (userId: string) => `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`;

async function list(userId: string | null, query = "") {
  const call = request(app()).get(`/api/v1/tickets${query}`);
  return userId ? call.set("Authorization", await bearer(userId)) : call;
}

async function get(userId: string | null, id: string) {
  const call = request(app()).get(`/api/v1/tickets/${id}`);
  return userId ? call.set("Authorization", await bearer(userId)) : call;
}

const idsOf = (response: { body: { data: { id: string }[] } }) => response.body.data.map((item) => item.id);
const relationsOf = (response: { body: { data: { id: string; relation: string }[] } }) =>
  Object.fromEntries(response.body.data.map((item) => [item.id, item.relation]));
const withoutRequestId = ({ error: { requestId: _omit, ...rest } }: { error: { requestId: string } }) => rest;

const SUMMARY_KEYS = ["createdAt", "id", "intakeStatus", "priority", "processingStatus", "subject", "updatedAt"];
const FORBIDDEN_FIELDS = ["requesterId", "assignedAgentId", "reviewedByUserId"];

beforeEach(() => {
  dataset = SEEDS.map(recordOf);
  listCalls = [];
  detailCalls = [];
  writeCalls = [];
  ignoreScope = false;
});

describe("GET /api/v1/tickets với Agent: phạm vi và response", () => {
  it("Agent A thấy đúng ứng viên và ticket của mình ở cả năm trạng thái, mỗi mục có relation đúng", async () => {
    const response = await list(AGENT_A);

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(relationsOf(response)).toEqual({
      "101": "CANDIDATE",
      "102": "ASSIGNED_TO_ME",
      "103": "ASSIGNED_TO_ME",
      "104": "ASSIGNED_TO_ME",
      "105": "ASSIGNED_TO_ME",
      "106": "ASSIGNED_TO_ME",
    });
    expect(response.body.pagination).toEqual({ page: 1, pageSize: 20, total: 6 });
    // Cả năm trạng thái xử lý của ticket mình, kể cả CLOSED.
    const mine = response.body.data.filter((item: { relation: string }) => item.relation === "ASSIGNED_TO_ME");
    expect(mine.map((item: { processingStatus: string }) => item.processingStatus)).toEqual([
      "OPEN",
      "IN_PROGRESS",
      "WAITING_FOR_CUSTOMER",
      "RESOLVED",
      "CLOSED",
    ]);
  });

  it("mỗi mục có đúng 7 trường TicketSummary cộng relation, không có trường nội bộ hay description", async () => {
    const response = await list(AGENT_A);

    for (const item of response.body.data) {
      expect(Object.keys(item).sort()).toEqual([...SUMMARY_KEYS, "relation"].sort());
    }
    for (const field of [...FORBIDDEN_FIELDS, "description", "project", "review", "sla"]) {
      expect(response.text).not.toContain(field);
    }
    expect(response.text).not.toContain("Mô tả");
  });

  it("Agent B thấy ứng viên và ticket của B, không thấy ticket của A", async () => {
    const response = await list(AGENT_B);

    expect(response.status).toBe(200);
    expect(relationsOf(response)).toEqual({ "101": "CANDIDATE", "107": "ASSIGNED_TO_ME", "111": "ASSIGNED_TO_ME" });
    expect(response.body.pagination.total).toBe(3);
  });

  it("ticket của Agent khác, PENDING_REVIEW, REJECTED và ACCEPTED chưa giao nhưng không OPEN nằm ngoài danh sách của A", async () => {
    const ids = idsOf(await list(AGENT_A));

    for (const outside of ["107", "108", "109", "110", "111"]) expect(ids).not.toContain(outside);
  });

  it("danh tính Agent đi từ token xuống repository dưới dạng phạm vi AGENT", async () => {
    await list(AGENT_A);
    await list(AGENT_B);

    expect(listCalls.map((call) => call.scope)).toEqual([
      { kind: "AGENT", agentId: AGENT_A },
      { kind: "AGENT", agentId: AGENT_B },
    ]);
    expect(writeCalls).toEqual([]);
  });

  it.each([
    ["Agent A", AGENT_A, "CANDIDATE", ["101"]],
    ["Agent A", AGENT_A, "ASSIGNED_TO_ME", ["102", "103", "104", "105", "106"]],
    ["Agent B", AGENT_B, "CANDIDATE", ["101"]],
    ["Agent B", AGENT_B, "ASSIGNED_TO_ME", ["107", "111"]],
  ])("%s lọc relation=%s", async (_name, userId, relation, expected) => {
    const response = await list(userId, `?relation=${relation}`);

    expect(response.status).toBe(200);
    expect(idsOf(response)).toEqual(expected);
    expect(response.body.pagination.total).toBe(expected.length);
    expect(listCalls[0]?.query.relation).toBe(relation);
    for (const item of response.body.data) expect(item.relation).toBe(relation);
  });

  it("relation chỉ thu hẹp: kết hợp với bộ lọc khác vẫn nằm trong phạm vi của Agent", async () => {
    const response = await list(AGENT_A, "?relation=ASSIGNED_TO_ME&processingStatus=OPEN");

    expect(idsOf(response)).toEqual(["102"]);
    expect(listCalls[0]?.scope).toEqual({ kind: "AGENT", agentId: AGENT_A });
  });

  it("bộ lọc xuống ngoài phạm vi trả 200 với danh sách rỗng và total 0, không phải lỗi", async () => {
    const response = await list(AGENT_A, "?intakeStatus=PENDING_REVIEW");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: [], pagination: { page: 1, pageSize: 20, total: 0 } });
  });

  it("chuyển đủ bộ lọc, sort và phân trang xuống repository cùng với relation", async () => {
    await list(
      AGENT_A,
      "?page=2&pageSize=50&q=%20b%C3%A1o%20c%C3%A1o%20&intakeStatus=ACCEPTED&processingStatus=OPEN&priority=HIGH&sort=updatedAt%3Aasc&relation=CANDIDATE",
    );

    expect(listCalls[0]).toEqual({
      scope: { kind: "AGENT", agentId: AGENT_A },
      query: {
        page: 2,
        pageSize: 50,
        sort: "updatedAt:asc",
        q: "báo cáo",
        intakeStatus: "ACCEPTED",
        processingStatus: "OPEN",
        priority: "HIGH",
        relation: "CANDIDATE",
      },
    });
  });

  it("không gửi relation thì query xuống repository không có relation", async () => {
    await list(AGENT_A);

    expect(listCalls[0]?.query).toEqual({ page: 1, pageSize: 20, sort: "createdAt:desc" });
  });
});

describe("GET /api/v1/tickets với Agent: query bị từ chối", () => {
  it.each([
    ["relation sai chữ hoa", "relation=candidate", "relation"],
    ["relation rỗng", "relation=", "relation"],
    ["relation ngoài danh sách", "relation=ALL", "relation"],
    ["relation lặp", "relation=CANDIDATE&relation=ASSIGNED_TO_ME", "relation"],
    ["agentId của chính Agent", `agentId=${AGENT_A}`, "agentId"],
    ["agentId của Agent khác", `agentId=${AGENT_B}`, "agentId"],
    ["assignedAgentId", `assignedAgentId=${AGENT_A}`, "assignedAgentId"],
    ["requesterId", `requesterId=${CUSTOMER}`, "requesterId"],
    ["tham số lạ", "unknown=1", "unknown"],
    ["q lặp", "q=a&q=b", "q"],
    ["pageSize quá lớn", "pageSize=1000", "pageSize"],
  ])("%s: 400 INVALID_REQUEST và không gọi repository", async (_name, query, field) => {
    const response = await list(AGENT_A, `?${query}`);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
    expect(response.body.error.details.map((detail: { field: string }) => detail.field)).toContain(field);
    expect(listCalls).toEqual([]);
  });

  it("Agent B gửi agentId của A vẫn bị 400, không đọc được dữ liệu của A", async () => {
    const response = await list(AGENT_B, `?agentId=${AGENT_A}`);

    expect(response.status).toBe(400);
    expect(listCalls).toEqual([]);
  });

  it("không có token trả 401 và không gọi repository", async () => {
    const response = await list(null, "?relation=CANDIDATE");

    expect(response.status).toBe(401);
    expect(listCalls).toEqual([]);
  });
});

describe("GET /api/v1/tickets/{ticketId} với Agent", () => {
  it("ứng viên: TicketCandidate với đúng 6 trường và relation CANDIDATE", async () => {
    const response = await get(AGENT_A, "101");

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({
      data: {
        id: "101",
        subject: "Ticket 101",
        description: "Mô tả 101",
        priority: "HIGH",
        processingStatus: "OPEN",
        relation: "CANDIDATE",
      },
    });
    expect(Object.keys(response.body.data).sort()).toEqual(
      ["description", "id", "priority", "processingStatus", "relation", "subject"],
    );
  });

  it("ứng viên không lộ dự án, xét duyệt, SLA, mốc thời gian, người yêu cầu hay người phụ trách", async () => {
    const response = await get(AGENT_A, "101");

    for (const field of [...FORBIDDEN_FIELDS, "project", "review", "sla", "acceptedAt", "createdAt", "updatedAt", "PRJ-NOI-BO"]) {
      expect(response.text).not.toContain(field);
    }
  });

  it("cả hai Agent đều đọc được ứng viên", async () => {
    expect((await get(AGENT_A, "101")).body.data.relation).toBe("CANDIDATE");
    expect((await get(AGENT_B, "101")).body.data.relation).toBe("CANDIDATE");
  });

  it.each(["102", "103", "104", "105", "106"])("ticket %s giao cho A: TicketDetail kèm relation ASSIGNED_TO_ME", async (id) => {
    const response = await get(AGENT_A, id);

    expect(response.status).toBe(200);
    expect(response.body.data.relation).toBe("ASSIGNED_TO_ME");
    expect(Object.keys(response.body.data).sort()).toEqual(
      [
        "acceptedAt", "createdAt", "description", "id", "intakeStatus", "priority", "processingStatus",
        "project", "relation", "review", "sla", "subject", "updatedAt",
      ],
    );
    expect(Object.keys(response.body.data.review).sort()).toEqual(
      ["adjustmentReason", "confirmed", "proposed", "rejectionReason", "reviewedAt"],
    );
    for (const field of FORBIDDEN_FIELDS) expect(response.text).not.toContain(field);
  });

  it("ticket của mình trả TicketDetail đầy đủ theo danh sách trường đã duyệt", async () => {
    const response = await get(AGENT_A, "103");

    expect(response.body.data).toMatchObject({
      id: "103",
      subject: "Ticket 103",
      description: "Mô tả 103",
      intakeStatus: "ACCEPTED",
      processingStatus: "IN_PROGRESS",
      priority: "HIGH",
      project: { code: "PRJ-NOI-BO", name: "Dự án nội bộ", handedOverAt: "2026-11-01T00:00:00.000Z" },
      relation: "ASSIGNED_TO_ME",
    });
  });

  it("phạm vi AGENT mang đúng ID từ token xuống repository", async () => {
    await get(AGENT_A, "101");
    await get(AGENT_B, "107");

    expect(detailCalls).toEqual([
      { ticketId: "101", scope: { kind: "AGENT", agentId: AGENT_A } },
      { ticketId: "107", scope: { kind: "AGENT", agentId: AGENT_B } },
    ]);
  });

  it.each([
    ["giao cho Agent khác", "107"],
    ["giao cho Agent khác, còn OPEN", "111"],
    ["PENDING_REVIEW", "108"],
    ["REJECTED", "109"],
    ["chưa giao nhưng không còn OPEN", "110"],
  ])("ngoài phạm vi (%s): 404 NOT_FOUND giống hệt ID không tồn tại, chỉ khác requestId", async (_name, id) => {
    const outside = await get(AGENT_A, id);
    const missing = await get(AGENT_A, MAX_ID);

    expect(outside.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(outside.body.error.code).toBe("NOT_FOUND");
    expect(withoutRequestId(outside.body)).toEqual(withoutRequestId(missing.body));
    expect(outside.text).not.toContain("Mô tả");
  });

  it("Agent B không đọc được ticket của A", async () => {
    const response = await get(AGENT_B, "102");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });

  it("lớp phòng thủ: repository trả nhầm ticket ngoài phạm vi thì service vẫn trả 404, không lộ dữ liệu", async () => {
    ignoreScope = true;

    const response = await get(AGENT_A, "107");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
    expect(response.text).not.toContain("Mô tả");
  });

  it("lớp phòng thủ ở danh sách: bản ghi ngoài phạm vi lọt tới mapper thì trả 500 đã lọc, không trả dữ liệu", async () => {
    ignoreScope = true;
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = await list(AGENT_A);

      expect(response.status).toBe(500);
      expect(response.body.error.code).toBe("INTERNAL_ERROR");
      expect(response.body.data).toBeUndefined();
      expect(response.text).not.toContain("Ticket 107");
    } finally {
      logged.mockRestore();
    }
  });
});

describe("hồi quy Admin và Customer", () => {
  it("Admin list: phạm vi ALL, 7 trường cũ, không có relation và không lộ assignedAgentId", async () => {
    const response = await list(ADMIN);

    expect(response.status).toBe(200);
    expect(listCalls[0]?.scope).toEqual({ kind: "ALL" });
    expect(response.body.data).toHaveLength(SEEDS.length);
    for (const item of response.body.data) expect(Object.keys(item).sort()).toEqual(SUMMARY_KEYS);
    expect(response.text).not.toContain("relation");
    expect(response.text).not.toContain("assignedAgentId");
  });

  it("Admin detail: AdminTicketDetail có requesterId, assignedAgentId, reviewedByUserId và không có relation", async () => {
    const response = await get(ADMIN, "102");

    expect(response.status).toBe(200);
    expect(detailCalls[0]?.scope).toEqual({ kind: "ALL" });
    expect(response.body.data).toMatchObject({
      id: "102",
      requesterId: CUSTOMER,
      assignedAgentId: AGENT_A,
      review: { reviewedByUserId: ADMIN },
    });
    expect(response.body.data).not.toHaveProperty("relation");
  });

  it("Admin đọc được cả ticket ngoài phạm vi của Agent", async () => {
    for (const id of ["107", "108", "109", "110"]) expect((await get(ADMIN, id)).status).toBe(200);
  });

  it("Admin gửi relation: 400 INVALID_REQUEST, không gọi repository", async () => {
    const response = await list(ADMIN, "?relation=CANDIDATE");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
    expect(response.body.error.details).toEqual([{ field: "relation", message: "Trường không được chấp nhận." }]);
    expect(listCalls).toEqual([]);
  });

  it("Customer list: query hợp lệ được nhận với scope REQUESTER; relation hoặc query sai bị 400, không gọi repository thêm", async () => {
    expect((await list(CUSTOMER, "")).status).toBe(200);
    expect(listCalls).toHaveLength(1);
    expect(listCalls[0]?.scope).toEqual({ kind: "REQUESTER", requesterId: CUSTOMER });

    for (const query of ["?relation=CANDIDATE", "?page=0&unknown=1"]) {
      const response = await list(CUSTOMER, query);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("INVALID_REQUEST");
    }
    expect(listCalls).toHaveLength(1);
  });

  it("Customer detail: phạm vi REQUESTER, TicketDetail không có relation và không lộ trường nội bộ", async () => {
    const response = await get(CUSTOMER, "102");

    expect(response.status).toBe(200);
    expect(detailCalls[0]?.scope).toEqual({ kind: "REQUESTER", requesterId: CUSTOMER });
    expect(response.body.data).not.toHaveProperty("relation");
    for (const field of FORBIDDEN_FIELDS) expect(response.text).not.toContain(field);
  });
});

// Khóa cấu trúc điều kiện dùng chung. Đây KHÔNG phải bằng chứng truy vấn: WHERE thật cần được kiểm trên MySQL.
describe("ticket-access: điều kiện dùng chung", () => {
  const facts = (intake: IntakeStatus, processing: ProcessingStatus | null, assignedAgentId: string | null) => ({
    intakeStatus: intake,
    processingStatus: processing,
    assignedAgentId,
  });

  it.each([
    ["ACCEPTED/OPEN chưa giao", facts("ACCEPTED", "OPEN", null), true],
    ["ACCEPTED/OPEN đã giao", facts("ACCEPTED", "OPEN", AGENT_B), false],
    ["ACCEPTED/IN_PROGRESS chưa giao", facts("ACCEPTED", "IN_PROGRESS", null), false],
    ["PENDING_REVIEW", facts("PENDING_REVIEW", null, null), false],
    ["REJECTED", facts("REJECTED", null, null), false],
  ])("isClaimable: %s → %s", (_name, input, expected) => {
    expect(isClaimable(input)).toBe(expected);
  });

  it.each([
    ["ứng viên", facts("ACCEPTED", "OPEN", null), "CANDIDATE"],
    ["của mình, OPEN", facts("ACCEPTED", "OPEN", AGENT_A), "ASSIGNED_TO_ME"],
    ["của mình, CLOSED", facts("ACCEPTED", "CLOSED", AGENT_A), "ASSIGNED_TO_ME"],
    ["của Agent khác", facts("ACCEPTED", "IN_PROGRESS", AGENT_B), null],
    ["của Agent khác, OPEN", facts("ACCEPTED", "OPEN", AGENT_B), null],
    ["chưa giao, không OPEN", facts("ACCEPTED", "IN_PROGRESS", null), null],
    ["PENDING_REVIEW", facts("PENDING_REVIEW", null, null), null],
    ["REJECTED", facts("REJECTED", null, null), null],
  ])("relationOf cho Agent A: %s → %s", (_name, input, expected) => {
    expect(relationOf(input, AGENT_A)).toBe(expected);
  });

  it("ứng viên và ticket của mình không bao giờ giao nhau", () => {
    for (const intake of ["PENDING_REVIEW", "ACCEPTED", "REJECTED"] as const) {
      for (const processing of [null, "OPEN", "IN_PROGRESS", "RESOLVED"] as const) {
        for (const assigned of [null, AGENT_A, AGENT_B]) {
          const input = facts(intake, processing, assigned);
          expect(isClaimable(input) && relationOf(input, AGENT_A) === "ASSIGNED_TO_ME").toBe(false);
        }
      }
    }
  });

  it("cấu trúc điều kiện Prisma: ứng viên, ticket của mình, phạm vi đọc và bộ lọc relation", () => {
    expect(claimableWhere).toEqual({ intakeStatus: "ACCEPTED", processingStatus: "OPEN", assignedAgentId: null });
    expect(assignedToWhere(AGENT_A)).toEqual({ assignedAgentId: 3n, intakeStatus: "ACCEPTED" });
    expect(agentReadWhere(AGENT_A)).toEqual({ OR: [assignedToWhere(AGENT_A), claimableWhere] });
    expect(relationWhere(AGENT_A, "CANDIDATE")).toEqual(claimableWhere);
    expect(relationWhere(AGENT_A, "ASSIGNED_TO_ME")).toEqual(assignedToWhere(AGENT_A));
  });
});
