// Mức kiểm: API trong tiến trình bằng supertest trên createApp thật (route, xác thực, vai trò, validate, service, mapper,
// error handler) cho POST /api/v1/tickets/{ticketId}/claim-requests. JWT là thật. Repository ticket là bản giả trong bộ nhớ.
//
// Giới hạn bằng chứng: bản giả mô phỏng giao dịch bằng bộ đệm ghi (commit khi thành công, bỏ khi lỗi) và ghi lại thứ tự
// thao tác. Test chứng minh thứ tự kiểm quyền và validation, ánh xạ mã lỗi, danh tính đi từ token xuống repository, thứ
// tự thao tác trong giao dịch, một mốc thời gian cho claim và event, và ca từ chối không ghi gì.
// Test KHÔNG chứng minh khóa hàng, unique index, rollback thật, WHERE của phạm vi đọc hay cạnh tranh với phân công:
// những điều đó cần test riêng trên MySQL cô lập. Hình dạng lỗi P2002 qua adapter cũng chưa được kiểm ở đây: phần kiểm
// isPendingClaimViolation ở cuối file chỉ khóa các giả định đã nêu trong repository.
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository } from "../../src/modules/auth/auth.repository.js";
import type { AccessFacts } from "../../src/modules/tickets/ticket-access.js";
import type { IntakeStatus, ProcessingStatus } from "../../src/modules/tickets/ticket.mapper.js";
import {
  type ClaimOps,
  type InsertClaimResult,
  PENDING_CLAIM_INDEX,
  type TicketRepository,
  isPendingClaimViolation,
} from "../../src/modules/tickets/ticket.repository.js";
import type { Role } from "../../src/shared/auth/authenticate.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { unusedSlaRepository } from "../support/app-deps.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
});
const NOW = new Date("2026-12-07T08:00:00.000Z");
const CUSTOMER = "1";
const AGENT_A = "3";
const ADMIN = "4";
const AGENT_B = "5";
const INACTIVE_AGENT = "6";
const MAX_ID = "18446744073709551615";

const ACCOUNTS: Record<string, { role: Role; status: "ACTIVE" | "INACTIVE" }> = {
  [CUSTOMER]: { role: "CUSTOMER", status: "ACTIVE" },
  [AGENT_A]: { role: "AGENT", status: "ACTIVE" },
  [ADMIN]: { role: "ADMIN", status: "ACTIVE" },
  [AGENT_B]: { role: "AGENT", status: "ACTIVE" },
  [INACTIVE_AGENT]: { role: "AGENT", status: "INACTIVE" },
};

const authRepository: AuthRepository = {
  findLoginRecordByEmail: async () => null,
  findProfileById: async () => null,
  findCredentialsById: async () => null,
  updateFullName: async () => false,
  changePassword: async () => false,
  findAccount: async (id) => {
    const account = ACCOUNTS[id];
    return account ? { id, role: account.role, status: account.status, authVersion: 0 } : null;
  },
};

interface TicketState {
  intake: IntakeStatus;
  processing: ProcessingStatus | null;
  assignedTo: string | null;
}
interface ClaimRow {
  id: string;
  ticketId: string;
  agentId: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
  requestedAt: Date | null;
}
interface EventRow {
  ticketId: string;
  claimId: string;
  agentId: string;
  requestedAt: Date;
}

const SEEDS: Record<string, TicketState> = {
  "201": { intake: "ACCEPTED", processing: "OPEN", assignedTo: null }, // ứng viên sạch
  "202": { intake: "ACCEPTED", processing: "IN_PROGRESS", assignedTo: AGENT_A }, // của A
  "203": { intake: "ACCEPTED", processing: "CLOSED", assignedTo: AGENT_A }, // của A, đã đóng
  "204": { intake: "ACCEPTED", processing: "IN_PROGRESS", assignedTo: AGENT_B }, // của B
  "205": { intake: "PENDING_REVIEW", processing: null, assignedTo: null },
  "206": { intake: "REJECTED", processing: null, assignedTo: null },
  "207": { intake: "ACCEPTED", processing: "IN_PROGRESS", assignedTo: null }, // chưa giao, không còn OPEN
  "208": { intake: "ACCEPTED", processing: "OPEN", assignedTo: null }, // A đã có claim PENDING
  "209": { intake: "ACCEPTED", processing: "OPEN", assignedTo: null }, // chỉ B có claim PENDING
  "210": { intake: "ACCEPTED", processing: "OPEN", assignedTo: null }, // A có claim REJECTED và CANCELLED
};
const SEED_CLAIMS: ClaimRow[] = [
  { id: "801", ticketId: "208", agentId: AGENT_A, status: "PENDING", requestedAt: new Date("2026-12-06T01:00:00.000Z") },
  { id: "802", ticketId: "209", agentId: AGENT_B, status: "PENDING", requestedAt: new Date("2026-12-06T02:00:00.000Z") },
  { id: "803", ticketId: "210", agentId: AGENT_A, status: "REJECTED", requestedAt: new Date("2026-12-05T01:00:00.000Z") },
  { id: "804", ticketId: "210", agentId: AGENT_A, status: "CANCELLED", requestedAt: new Date("2026-12-05T02:00:00.000Z") },
];

let tickets: Record<string, TicketState>;
let claims: ClaimRow[];
let events: EventRow[];
let log: string[];
let readCalls: { ticketId: string; agentId: string }[];
let inserts: { ticketId: string; agentId: string; requestedAt: Date }[];
let nextClaimId: number;
let clock: number;
// Mô phỏng thay đổi xảy ra giữa lần đọc phạm vi và lúc lấy khóa (ví dụ Admin phân công).
let afterRead: (() => void) | undefined;
let lockedAgent: { role: "CUSTOMER" | "AGENT" | "ADMIN"; status: "ACTIVE" | "INACTIVE" } | null;
let insertOverride: InsertClaimResult | undefined;
let insertError: Error | undefined;
let eventError: Error | undefined;

// Hàm phạm vi viết độc lập với ticket-access.ts để test không lặp lại chính logic đang kiểm.
const readable = (state: TicketState, agentId: string) =>
  state.assignedTo === agentId || (state.intake === "ACCEPTED" && state.processing === "OPEN" && state.assignedTo === null);

const repository: TicketRepository = {
  async inTransaction() {
    throw new Error("Claim không được mở giao dịch ghi ticket.");
  },
  async inAssignmentTransaction() {
    throw new Error("Claim không được mở giao dịch phân công.");
  },
  async findDetail() {
    // Dùng để lấy 404 chuẩn của detail ngoài phạm vi: bản giả luôn không tìm thấy.
    return null;
  },
  async findClaimPage() {
    throw new Error("Tạo claim không được liệt kê claim.");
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
    throw new Error("Tạo claim không được quyết định claim.");
  },
  async findTicketClaimPage() {
    throw new Error("Tạo claim không được liệt kê claim của ticket.");
  },
  async findPage() {
    throw new Error("Claim không được liệt kê ticket.");
  },
  async findReadableFacts(ticketId, agentId): Promise<AccessFacts | null> {
    log.push("findReadableFacts");
    readCalls.push({ ticketId, agentId });
    const state = tickets[ticketId];
    const result = state && readable(state, agentId)
      ? { intakeStatus: state.intake, processingStatus: state.processing, assignedAgentId: state.assignedTo }
      : null;
    afterRead?.();
    return result;
  },
  async inClaimTransaction(run) {
    log.push("begin");
    const stagedClaims: ClaimRow[] = [];
    const stagedEvents: EventRow[] = [];
    const ops: ClaimOps = {
      async lockTicketForClaim(ticketId) {
        log.push("lockTicket");
        const state = tickets[ticketId];
        return state
          ? { intakeStatus: state.intake, processingStatus: state.processing, assignedAgentId: state.assignedTo }
          : null;
      },
      async lockAgentForClaim() {
        log.push("lockAgent");
        return lockedAgent;
      },
      async hasPendingClaim(ticketId, agentId) {
        log.push("hasPendingClaim");
        return [...claims, ...stagedClaims].some(
          (claim) => claim.ticketId === ticketId && claim.agentId === agentId && claim.status === "PENDING",
        );
      },
      async insertPendingClaim(input) {
        log.push("insertClaim");
        inserts.push(input);
        if (insertError) throw insertError;
        if (insertOverride) return insertOverride;
        const id = String(nextClaimId++);
        stagedClaims.push({ id, ticketId: input.ticketId, agentId: input.agentId, status: "PENDING", requestedAt: input.requestedAt });
        return { kind: "CREATED", claimId: id };
      },
      async recordClaimRequested(input) {
        log.push("recordEvent");
        if (eventError) throw eventError;
        stagedEvents.push({
          ticketId: input.ticketId,
          claimId: input.claimId,
          agentId: input.agentId,
          requestedAt: input.requestedAt,
        });
      },
    };
    try {
      const result = await run(ops);
      claims.push(...stagedClaims);
      events.push(...stagedEvents);
      log.push("commit");
      return result;
    } catch (error) {
      log.push("rollback");
      throw error;
    }
  },
};

// Mỗi lần gọi now() tăng 1 ms: nếu service lấy mốc hai lần cho claim và event thì hai giá trị sẽ lệch nhau.
const app = () =>
  createApp({
    authConfig: config,
    authRepository,
    slaRepository: unusedSlaRepository,
    ticketRepository: repository,
    now: () => new Date(NOW.getTime() + clock++),
  });
const bearer = async (userId: string) => `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`;

async function claim(userId: string | null, id: string, body?: unknown) {
  let call = request(app()).post(`/api/v1/tickets/${id}/claim-requests`);
  if (userId) call = call.set("Authorization", await bearer(userId));
  return body === undefined ? call : call.send(body as object);
}

const withoutRequestId = ({ error: { requestId: _omit, ...rest } }: { error: { requestId: string } }) => rest;
const CLAIM_KEYS = ["agentId", "decisionReason", "id", "requestedAt", "reviewedAt", "status", "ticketId"];
const GENERIC_403 = "Bạn không có quyền thực hiện thao tác này.";

const snapshot = () => JSON.stringify({ tickets, claims, events });

beforeEach(() => {
  tickets = structuredClone(SEEDS);
  claims = structuredClone(SEED_CLAIMS);
  events = [];
  log = [];
  readCalls = [];
  inserts = [];
  nextClaimId = 9001;
  clock = 0;
  afterRead = undefined;
  lockedAgent = { role: "AGENT", status: "ACTIVE" };
  insertOverride = undefined;
  insertError = undefined;
  eventError = undefined;
});

describe("POST /tickets/{id}/claim-requests: thành công", () => {
  it("201 với đúng shape Claim ở PENDING, no-store, và không có trường ngoài hợp đồng", async () => {
    const response = await claim(AGENT_A, "201");

    expect(response.status).toBe(201);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual({
      data: {
        id: "9001",
        ticketId: "201",
        agentId: AGENT_A,
        status: "PENDING",
        requestedAt: claims.find((row) => row.id === "9001")!.requestedAt!.toISOString(),
        reviewedAt: null,
        decisionReason: null,
      },
    });
    expect(Object.keys(response.body.data).sort()).toEqual(CLAIM_KEYS);
    expect(response.text).not.toContain("reviewedByUserId");
  });

  it("đúng một claim PENDING và một event; không đổi ticket", async () => {
    const before = JSON.parse(snapshot()).tickets;

    await claim(AGENT_A, "201");

    expect(claims.filter((row) => row.ticketId === "201")).toEqual([
      expect.objectContaining({ id: "9001", agentId: AGENT_A, status: "PENDING" }),
    ]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ ticketId: "201", claimId: "9001", agentId: AGENT_A });
    // Tạo claim không đổi assignee hay trạng thái xử lý, nên không cấp quyền xử lý.
    expect(tickets).toEqual(before);
    expect(tickets["201"]!.assignedTo).toBeNull();
  });

  it("thứ tự thao tác: đọc phạm vi ngoài giao dịch → khóa ticket → khóa user → kiểm claim chờ → ghi claim → ghi event → commit", async () => {
    await claim(AGENT_A, "201");

    expect(log).toEqual([
      "findReadableFacts",
      "begin",
      "lockTicket",
      "lockAgent",
      "hasPendingClaim",
      "insertClaim",
      "recordEvent",
      "commit",
    ]);
  });

  it("claim và event dùng cùng một mốc requestedAt, và response trả đúng mốc đó", async () => {
    const response = await claim(AGENT_A, "201");

    expect(inserts).toHaveLength(1);
    expect(events[0]!.requestedAt.getTime()).toBe(inserts[0]!.requestedAt.getTime());
    expect(claims.find((row) => row.id === "9001")!.requestedAt!.getTime()).toBe(inserts[0]!.requestedAt.getTime());
    expect(response.body.data.requestedAt).toBe(inserts[0]!.requestedAt.toISOString());
  });

  it("danh tính Agent đi từ token xuống repository, mỗi Agent một claim của chính mình", async () => {
    await claim(AGENT_A, "201");
    await claim(AGENT_B, "201");

    expect(readCalls).toEqual([
      { ticketId: "201", agentId: AGENT_A },
      { ticketId: "201", agentId: AGENT_B },
    ]);
    expect(inserts.map((input) => input.agentId)).toEqual([AGENT_A, AGENT_B]);
    expect(events.map((event) => event.agentId)).toEqual([AGENT_A, AGENT_B]);
  });

  it("body {} và không gửi body đều hợp lệ", async () => {
    expect((await claim(AGENT_A, "201", {})).status).toBe(201);
    expect((await claim(AGENT_B, "201")).status).toBe(201);
  });

  it("claim PENDING của Agent khác không chặn: cả hai cùng PENDING trên một ticket", async () => {
    const response = await claim(AGENT_A, "209");

    expect(response.status).toBe(201);
    expect(claims.filter((row) => row.ticketId === "209" && row.status === "PENDING").map((row) => row.agentId).sort()).toEqual([
      AGENT_A,
      AGENT_B,
    ]);
  });

  it("claim đã kết thúc (REJECTED, CANCELLED) của chính Agent không chặn và được giữ nguyên", async () => {
    const before = claims.filter((row) => ["803", "804"].includes(row.id)).map((row) => ({ ...row }));

    const response = await claim(AGENT_A, "210");

    expect(response.status).toBe(201);
    expect(claims.filter((row) => ["803", "804"].includes(row.id))).toEqual(before);
    expect(claims.filter((row) => row.ticketId === "210" && row.status === "PENDING")).toHaveLength(1);
  });
});

describe("POST /tickets/{id}/claim-requests: thứ tự xác thực, vai trò và validation", () => {
  it("không có token: 401, không đụng repository", async () => {
    const response = await claim(null, "201");

    expect(response.status).toBe(401);
    expect(log).toEqual([]);
  });

  it("Agent bị vô hiệu hóa: authenticate trả 401 như cũ, không đụng repository", async () => {
    const response = await claim(INACTIVE_AGENT, "201");

    expect(response.status).toBe(401);
    expect(log).toEqual([]);
  });

  it.each([
    ["Customer", CUSTOMER],
    ["Admin", ADMIN],
  ])("%s: 403 FORBIDDEN trước khi validate ID và body, không đụng repository", async (_name, userId) => {
    const valid = await claim(userId, "201");
    const invalid = await claim(userId, "khong-phai-id", { agentId: "5" });

    for (const response of [valid, invalid]) {
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("FORBIDDEN");
    }
    expect(log).toEqual([]);
  });

  it.each(["abc", "0", "-1", "01", "18446744073709551616"])("ID %s: 400 INVALID_REQUEST, không đụng repository", async (id) => {
    const response = await claim(AGENT_A, id);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
    expect(log).toEqual([]);
  });

  it.each([
    ["agentId", { agentId: AGENT_B }],
    ["status", { status: "APPROVED" }],
    ["reason", { reason: "x" }],
  ])("body có trường lạ %s: 422 VALIDATION_ERROR, không đụng repository", async (field, body) => {
    const response = await claim(AGENT_A, "201", body);

    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(response.body.error.details.map((detail: { field: string }) => detail.field)).toContain(field);
    expect(log).toEqual([]);
  });

  it("JSON sai cú pháp: 400 INVALID_REQUEST, không đụng repository", async () => {
    const response = await request(app())
      .post("/api/v1/tickets/201/claim-requests")
      .set("Authorization", await bearer(AGENT_A))
      .set("Content-Type", "application/json")
      .send("{");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
    expect(log).toEqual([]);
  });
});

describe("POST /tickets/{id}/claim-requests: 404 che sự tồn tại", () => {
  it.each([
    ["ticket không tồn tại", MAX_ID],
    ["ticket giao cho Agent khác", "204"],
    ["PENDING_REVIEW", "205"],
    ["REJECTED", "206"],
    ["ACCEPTED chưa giao nhưng không còn OPEN", "207"],
  ])("%s: 404 NOT_FOUND cùng envelope với detail ngoài phạm vi, không mở giao dịch, không ghi", async (_name, id) => {
    const before = snapshot();

    const response = await claim(AGENT_A, id);
    const detail = await request(app()).get(`/api/v1/tickets/${MAX_ID}`).set("Authorization", await bearer(AGENT_A));

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
    expect(detail.status).toBe(404);
    expect(withoutRequestId(response.body)).toEqual(withoutRequestId(detail.body));
    expect(log.filter((entry) => entry !== "findReadableFacts")).toEqual([]);
    expect(snapshot()).toBe(before);
  });

  it("ticket biến mất giữa lần đọc phạm vi và lúc khóa: 404, không ghi", async () => {
    afterRead = () => {
      delete tickets["201"];
    };
    // Hook của chính test đã xóa ticket, nên chỉ so claim và event: service không được ghi gì.
    const before = JSON.stringify({ claims, events });

    const response = await claim(AGENT_A, "201");

    expect(response.status).toBe(404);
    expect(log).toEqual(["findReadableFacts", "begin", "lockTicket", "rollback"]);
    expect(JSON.stringify({ claims, events })).toBe(before);
  });
});

describe("POST /tickets/{id}/claim-requests: hai mã 409 và nhánh phòng thủ", () => {
  it.each([
    ["đã giao cho chính Agent, IN_PROGRESS", "202"],
    ["đã giao cho chính Agent, CLOSED", "203"],
  ])("%s: 409 ALREADY_ASSIGNED, không ghi", async (_name, id) => {
    const before = snapshot();

    const response = await claim(AGENT_A, id);

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("ALREADY_ASSIGNED");
    expect(response.body.data).toBeUndefined();
    expect(log).toEqual(["findReadableFacts", "begin", "lockTicket", "rollback"]);
    expect(snapshot()).toBe(before);
  });

  it("ứng viên đã có claim PENDING của chính Agent: 409 CLAIM_ALREADY_PENDING, không ghi claim hay event", async () => {
    const before = snapshot();

    const response = await claim(AGENT_A, "208");

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("CLAIM_ALREADY_PENDING");
    expect(log).toEqual(["findReadableFacts", "begin", "lockTicket", "lockAgent", "hasPendingClaim", "rollback"]);
    expect(snapshot()).toBe(before);
  });

  it("gửi lặp tuần tự: lần đầu 201, lần hai 409 CLAIM_ALREADY_PENDING, đúng một PENDING và một event", async () => {
    expect((await claim(AGENT_A, "201")).status).toBe(201);
    const second = await claim(AGENT_A, "201");

    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("CLAIM_ALREADY_PENDING");
    expect(claims.filter((row) => row.ticketId === "201" && row.status === "PENDING")).toHaveLength(1);
    expect(events).toHaveLength(1);
  });

  it.each([
    ["được giao cho Agent khác", () => { tickets["201"]!.assignedTo = AGENT_B; }],
    ["được giao cho chính Agent", () => { tickets["201"]!.assignedTo = AGENT_A; }],
  ])("ứng viên đọc được lúc đầu nhưng %s trước khi lấy khóa: 409 ALREADY_ASSIGNED, không ghi", async (_name, change) => {
    afterRead = change;
    const claimsBefore = JSON.stringify(claims);

    const response = await claim(AGENT_A, "201");

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("ALREADY_ASSIGNED");
    expect(log).toEqual(["findReadableFacts", "begin", "lockTicket", "rollback"]);
    expect(JSON.stringify(claims)).toBe(claimsBefore);
    expect(events).toEqual([]);
  });

  it("sau khi bị phân công trước lần đọc phạm vi, Agent khác nhận 404 (không phải 409)", async () => {
    tickets["201"]!.assignedTo = AGENT_B;

    const response = await claim(AGENT_A, "201");

    expect(response.status).toBe(404);
    expect(log).toEqual(["findReadableFacts"]);
  });

  it.each([
    ["processing đổi sang IN_PROGRESS", () => { tickets["201"]!.processing = "IN_PROGRESS"; }],
    ["intake đổi khỏi ACCEPTED", () => { tickets["201"]!.intake = "REJECTED"; tickets["201"]!.processing = null; }],
  ])("điều kiện ứng viên đổi giữa hai lần kiểm (%s): 409 STATE_CONFLICT, không ghi", async (_name, change) => {
    afterRead = change;

    const response = await claim(AGENT_A, "201");

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("STATE_CONFLICT");
    expect(log).toEqual(["findReadableFacts", "begin", "lockTicket", "rollback"]);
    expect(claims.filter((row) => row.ticketId === "201")).toEqual([]);
    expect(events).toEqual([]);
  });
});

describe("POST /tickets/{id}/claim-requests: Agent bị vô hiệu hóa giữa hai lần kiểm", () => {
  it.each([
    ["INACTIVE", { role: "AGENT", status: "INACTIVE" } as const],
    ["đổi vai trò", { role: "CUSTOMER", status: "ACTIVE" } as const],
    ["không còn dòng user", null],
  ])("khóa user thấy %s: 403 FORBIDDEN thông báo chung, không ghi", async (_name, row) => {
    lockedAgent = row;
    const before = snapshot();

    const response = await claim(AGENT_A, "201");

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("FORBIDDEN");
    expect(response.body.error.message).toBe(GENERIC_403);
    expect(log).toEqual(["findReadableFacts", "begin", "lockTicket", "lockAgent", "rollback"]);
    expect(snapshot()).toBe(before);
  });
});

describe("POST /tickets/{id}/claim-requests: lỗi ghi", () => {
  it("DB báo vi phạm đúng chỉ mục claim PENDING: 409 CLAIM_ALREADY_PENDING, không ghi event, rollback", async () => {
    insertOverride = { kind: "DUPLICATE_PENDING" };
    const before = snapshot();

    const response = await claim(AGENT_A, "201");

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("CLAIM_ALREADY_PENDING");
    expect(log).toEqual(["findReadableFacts", "begin", "lockTicket", "lockAgent", "hasPendingClaim", "insertClaim", "rollback"]);
    expect(snapshot()).toBe(before);
  });

  it("lỗi khác khi ghi claim đi qua xử lý lỗi chung: 500 đã lọc, không bị ánh xạ thành CLAIM_ALREADY_PENDING", async () => {
    insertError = new Error("chi tiết nội bộ của DB");
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = await claim(AGENT_A, "201");

      expect(response.status).toBe(500);
      expect(response.body.error.code).toBe("INTERNAL_ERROR");
      expect(response.text).not.toContain("chi tiết nội bộ");
      expect(events).toEqual([]);
    } finally {
      logged.mockRestore();
    }
  });

  it("lỗi ghi event: 500 đã lọc, không trả thành công, claim đã ghi trong giao dịch bị bỏ", async () => {
    eventError = new Error("chi tiết nội bộ của event");
    const before = snapshot();
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = await claim(AGENT_A, "201");

      expect(response.status).toBe(500);
      expect(response.body.error.code).toBe("INTERNAL_ERROR");
      expect(response.body.data).toBeUndefined();
      expect(response.text).not.toContain("chi tiết nội bộ");
      // Claim đã được ghi trước event rồi mới bị bỏ: bản giả chỉ commit khi giao dịch thành công.
      expect(log).toEqual([
        "findReadableFacts",
        "begin",
        "lockTicket",
        "lockAgent",
        "hasPendingClaim",
        "insertClaim",
        "recordEvent",
        "rollback",
      ]);
      expect(snapshot()).toBe(before);
    } finally {
      logged.mockRestore();
    }
  });
});

// Khóa các giả định về lỗi P2002 đã nêu trong ticket.repository.ts. Đây KHÔNG phải bằng chứng về lỗi thật của adapter:
// hình dạng thật của meta cần được xác nhận trên MySQL cô lập.
describe("isPendingClaimViolation: chỉ nhận đúng chỉ mục unique của claim PENDING", () => {
  const violation = (meta: unknown, code = "P2002") => Object.assign(new Error("trùng"), { code, meta });

  it.each([
    ["chỉ mục nằm trong meta.target dạng chuỗi", { target: PENDING_CLAIM_INDEX }],
    ["chỉ mục nằm trong meta.target dạng mảng", { target: [PENDING_CLAIM_INDEX] }],
    ["chỉ mục lồng trong meta.driverAdapterError", { driverAdapterError: { cause: { constraint: { index: PENDING_CLAIM_INDEX } } } }],
    ["target là đúng bộ ba cột (snake_case)", { target: ["ticket_id", "agent_id", "pending_marker"] }],
    ["target là đúng bộ ba cột (camelCase)", { target: ["pendingMarker", "agentId", "ticketId"] }],
  ])("nhận: %s", (_name, meta) => {
    expect(isPendingClaimViolation(violation(meta))).toBe(true);
  });

  it.each([
    ["chỉ mục unique khác", violation({ target: "users_email_key" })],
    ["bộ cột thiếu pending_marker", violation({ target: ["ticket_id", "agent_id"] })],
    ["tên chỉ mục chỉ chứa một phần", violation({ target: `x${PENDING_CLAIM_INDEX}` })],
    ["không có meta", violation(undefined)],
    ["mã lỗi khóa ngoại P2003", violation({ target: PENDING_CLAIM_INDEX }, "P2003")],
    ["lỗi thường không có mã", new Error("lỗi")],
    ["giá trị không phải object", "P2002"],
    ["null", null],
  ])("không nhận: %s", (_name, error) => {
    expect(isPendingClaimViolation(error)).toBe(false);
  });
});
