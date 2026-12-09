// Mức kiểm: API trong tiến trình bằng supertest trên createApp thật (xác thực, vai trò, validate params/body, service,
// controller, error handler). Repository ticket là bản giả có giao dịch mô phỏng (ghi tạm, commit hoặc rollback);
// JWT là thật.
// Chưa chạm MySQL: khóa hàng thật (FOR UPDATE kèm ticket_id, FOR SHARE trên user), thứ tự khóa giữa các luồng, cập nhật có
// điều kiện, cạnh tranh giữa hai request, rollback thật của InnoDB, cũng như việc repository thật ghi đúng lịch sử
// (source CLAIM_APPROVAL, claim_request_id), visibility STAFF_ONLY của sự kiện và đúng một thông báo cần kiểm trên MySQL
// (suite riêng, chưa được duyệt). Bản giả chỉ cho thấy service gọi các thao tác đúng thứ tự, truyền đúng tham số và dữ
// liệu sự kiện, và rollback khi một lần ghi lỗi.
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository } from "../../src/modules/auth/auth.repository.js";
import { CLAIM_CANCELLED_BY_CLAIM_APPROVAL_REASON } from "../../src/modules/tickets/ticket.service.js";
import type {
  ClaimApprovalRecord,
  ClaimDecisionOps,
  ClaimRecord,
  ClaimStatus,
  LockedAgentRow,
  TicketRepository,
} from "../../src/modules/tickets/ticket.repository.js";
import type { IntakeStatus, ProcessingStatus } from "../../src/modules/tickets/ticket.mapper.js";
import type { Role } from "../../src/shared/auth/authenticate.js";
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
const AGENT_B = "5";
const AGENT_C = "6";
const ADMIN = "4";
const ACCOUNTS: Record<string, Role> = {
  [CUSTOMER]: "CUSTOMER",
  [AGENT_A]: "AGENT",
  [AGENT_B]: "AGENT",
  [ADMIN]: "ADMIN",
};
const MAX_ID = "18446744073709551615";
const OVER_MAX_ID = "18446744073709551616";
const INVALID_AGENT_MESSAGE = "Agent đăng ký không còn hoạt động.";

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

interface TicketState {
  intake: IntakeStatus;
  processing: ProcessingStatus | null;
  assignedTo: string | null;
}
interface ClaimRow {
  id: string;
  ticketId: string;
  agentId: string;
  status: ClaimStatus;
  requestedAt: Date;
  reviewedAt: Date | null;
  decisionReason: string | null;
}

const OPEN: TicketState = { intake: "ACCEPTED", processing: "OPEN", assignedTo: null };
const seedTickets = (): Record<string, TicketState> => ({
  "104": { ...OPEN }, // 301 (A), 302 (B), 303 (C) đều PENDING
  "105": { ...OPEN }, // chỉ có claim 401 của A
  "106": { intake: "ACCEPTED", processing: "IN_PROGRESS", assignedTo: null }, // chưa gán nhưng không còn OPEN
  "107": { intake: "PENDING_REVIEW", processing: null, assignedTo: null },
  "108": { intake: "REJECTED", processing: null, assignedTo: null },
  "109": { intake: "ACCEPTED", processing: "IN_PROGRESS", assignedTo: AGENT_B }, // đã có người phụ trách
  "110": { ...OPEN }, // claim đã kết thúc
  "111": { ...OPEN }, // claim của Agent không hợp lệ
  [MAX_ID]: { ...OPEN },
});
const row = (id: string, ticketId: string, agentId: string, status: ClaimStatus): ClaimRow => ({
  id,
  ticketId,
  agentId,
  status,
  requestedAt: new Date("2026-12-05T10:00:00.123Z"),
  reviewedAt: status === "PENDING" ? null : new Date("2026-12-05T11:00:00.000Z"),
  decisionReason: status === "PENDING" ? null : "Lý do cũ.",
});
const seedClaims = (): ClaimRow[] => [
  row("301", "104", AGENT_A, "PENDING"),
  row("302", "104", AGENT_B, "PENDING"),
  row("303", "104", AGENT_C, "PENDING"),
  row("401", "105", AGENT_A, "PENDING"),
  row("701", "106", AGENT_A, "PENDING"),
  row("702", "107", AGENT_A, "PENDING"),
  row("703", "108", AGENT_A, "PENDING"),
  row("801", "109", AGENT_A, "CANCELLED"),
  row("802", "109", AGENT_B, "PENDING"),
  row("601", "110", AGENT_A, "APPROVED"),
  row("602", "110", AGENT_B, "REJECTED"),
  row("603", "110", AGENT_C, "CANCELLED"),
  row("901", "111", "7", "PENDING"), // Agent INACTIVE
  row("902", "111", "8", "PENDING"), // role CUSTOMER
  row("903", "111", "9", "PENDING"), // không tồn tại
  row("904", "111", "10", "PENDING"), // role ADMIN
  row("905", "111", AGENT_A, "PENDING"), // hợp lệ, cạnh tranh
  row("501", MAX_ID, AGENT_A, "PENDING"),
];
const seedUsers = (): Record<string, LockedAgentRow> => ({
  [AGENT_A]: { role: "AGENT", status: "ACTIVE" },
  [AGENT_B]: { role: "AGENT", status: "ACTIVE" },
  [AGENT_C]: { role: "AGENT", status: "ACTIVE" },
  "7": { role: "AGENT", status: "INACTIVE" },
  "8": { role: "CUSTOMER", status: "ACTIVE" },
  "10": { role: "ADMIN", status: "ACTIVE" },
});

let tickets: Record<string, TicketState>;
let claims: ClaimRow[];
let users: Record<string, LockedAgentRow>;
let log: string[];
let assignCalls: { ticketId: string; agentId: string; assignedAt: Date }[];
let approveCalls: { ticketId: string; claimId: string; adminId: string; approvedAt: Date }[];
let cancelCalls: { claimIds: string[]; adminId: string; at: Date; reason: string }[];
let approvals: ClaimApprovalRecord[];
let clock: number;
let recordError: Error | undefined;
// Mô phỏng điều kiện đổi giữa lúc khóa và lúc cập nhật có điều kiện.
let assignMisses: boolean;
let approveMisses: boolean;
// Ghi đè số dòng thực sự bị hủy.
let cancelCountOverride: number | undefined;
// Trường thừa mà repository giả trả về để kiểm danh sách cho phép của controller.
let extraFields: Record<string, unknown>;

const toRecord = (claim: ClaimRow): ClaimRecord => ({
  id: claim.id,
  ticketId: claim.ticketId,
  agentId: claim.agentId,
  status: claim.status,
  requestedAt: claim.requestedAt,
  reviewedAt: claim.reviewedAt,
  decisionReason: claim.decisionReason,
});

const repository: TicketRepository = {
  async inTransaction() {
    throw new Error("Approve claim không được mở giao dịch ghi ticket.");
  },
  async inAssignmentTransaction() {
    throw new Error("Approve claim không được mở giao dịch phân công trực tiếp.");
  },
  async inClaimTransaction() {
    throw new Error("Approve claim không được mở giao dịch tạo claim.");
  },
  async findReadableFacts() {
    throw new Error("Approve claim không được kiểm phạm vi đọc của Agent.");
  },
  async findDetail() {
    throw new Error("Approve claim không được đọc chi tiết ticket.");
  },
  async findPage() {
    throw new Error("Approve claim không được liệt kê ticket.");
  },
  async findClaimPage() {
    throw new Error("Approve claim không được liệt kê claim của Agent.");
  },
  async findTicketClaimPage() {
    throw new Error("Approve claim không được liệt kê claim của ticket.");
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
  async inClaimDecisionTransaction(run) {
    log.push("begin");
    // Ghi tạm: chỉ áp vào trạng thái chung khi giao dịch commit, bỏ khi rollback.
    const stagedTickets = new Map<string, TicketState>();
    const stagedClaims = new Map<string, ClaimRow>();
    const stagedApprovals: ClaimApprovalRecord[] = [];
    const ticketOf = (id: string) => stagedTickets.get(id) ?? tickets[id];
    const claimOf = (id: string) => stagedClaims.get(id) ?? claims.find((claim) => claim.id === id);
    const allClaims = () => claims.map((claim) => stagedClaims.get(claim.id) ?? claim);
    const ops: ClaimDecisionOps = {
      async lockTicketForClaimDecision(ticketId) {
        log.push("lockTicket");
        const state = ticketOf(ticketId);
        return state
          ? { intakeStatus: state.intake, processingStatus: state.processing, assignedAgentId: state.assignedTo }
          : null;
      },
      async lockClaim(ticketId, claimId) {
        log.push("lockClaim");
        const found = claimOf(claimId);
        // Điều kiện ticket_id nằm trong truy vấn khóa: claim của ticket khác coi như không tồn tại.
        return found && found.ticketId === ticketId ? { agentId: found.agentId, status: found.status } : null;
      },
      async lockAgentForClaimDecision(agentId) {
        log.push("lockAgent");
        return users[agentId] ?? null;
      },
      async assignIfUnassigned(input) {
        log.push("assign");
        assignCalls.push(input);
        const state = ticketOf(input.ticketId);
        if (assignMisses || !state) return false;
        if (state.intake !== "ACCEPTED" || state.processing !== "OPEN" || state.assignedTo !== null) return false;
        stagedTickets.set(input.ticketId, { ...state, assignedTo: input.agentId });
        return true;
      },
      async approveClaimIfPending(input) {
        log.push("approveClaim");
        approveCalls.push(input);
        const found = claimOf(input.claimId);
        if (approveMisses || !found || found.ticketId !== input.ticketId || found.status !== "PENDING") return null;
        const updated: ClaimRow = { ...found, status: "APPROVED", reviewedAt: input.approvedAt, decisionReason: null };
        stagedClaims.set(updated.id, updated);
        return { ...toRecord(updated), ...extraFields } as ClaimRecord;
      },
      async findPendingClaimIds(ticketId) {
        log.push("findPending");
        return allClaims()
          .filter((claim) => claim.ticketId === ticketId && claim.status === "PENDING")
          .map((claim) => claim.id)
          .sort((a, b) => Number(a) - Number(b));
      },
      async cancelClaims(input) {
        log.push("cancelClaims");
        cancelCalls.push(input);
        let count = 0;
        for (const id of input.claimIds) {
          const found = claimOf(id);
          if (!found || found.status !== "PENDING") continue;
          stagedClaims.set(id, { ...found, status: "CANCELLED", reviewedAt: input.at, decisionReason: input.reason });
          count += 1;
        }
        return cancelCountOverride ?? count;
      },
      async recordClaimApproval(input) {
        log.push("recordApproval");
        approvals.push(input);
        if (recordError) throw recordError;
        stagedApprovals.push(input);
      },
      // Approve không được dùng các thao tác của reject.
      async rejectClaimIfPending() {
        throw new Error("Approve không được từ chối claim.");
      },
      async recordClaimRejected() {
        throw new Error("Approve không được ghi sự kiện từ chối.");
      },
    };
    try {
      const result = await run(ops);
      for (const [id, state] of stagedTickets) tickets[id] = state;
      claims = allClaims();
      log.push("commit");
      return result;
    } catch (error) {
      log.push("rollback");
      throw error;
    }
  },
};

// Mỗi lần gọi now() tăng 1 ms: nếu service lấy mốc nhiều lần thì các lần ghi sẽ lệch nhau.
const app = () =>
  createApp({
    authConfig: config,
    authRepository,
    slaRepository: unusedSlaRepository,
    ticketRepository: repository,
    now: () => new Date(NOW.getTime() + clock++),
  });
const bearer = async (userId: string) => `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`;
const approveUrl = (ticketId: string, claimId: string) => `/api/v1/tickets/${ticketId}/claim-requests/${claimId}/approve`;

async function approve(userId: string | null, ticketId: string, claimId: string, body?: unknown) {
  let call = request(app()).post(approveUrl(ticketId, claimId));
  if (userId) call = call.set("Authorization", await bearer(userId));
  return body === undefined ? call : call.send(body as object);
}

const claimOf = (id: string) => claims.find((claim) => claim.id === id);
const statuses = (ticketId: string) =>
  Object.fromEntries(claims.filter((claim) => claim.ticketId === ticketId).map((claim) => [claim.id, claim.status]));
const CLAIM_KEYS = ["agentId", "decisionReason", "id", "requestedAt", "reviewedAt", "status", "ticketId"];

// Không có thao tác ghi nào được gọi và trạng thái không đổi.
function expectNothingWritten() {
  expect(assignCalls).toEqual([]);
  expect(approveCalls).toEqual([]);
  expect(cancelCalls).toEqual([]);
  expect(approvals).toEqual([]);
}

beforeEach(() => {
  tickets = seedTickets();
  claims = seedClaims();
  users = seedUsers();
  log = [];
  assignCalls = [];
  approveCalls = [];
  cancelCalls = [];
  approvals = [];
  clock = 0;
  recordError = undefined;
  assignMisses = false;
  approveMisses = false;
  cancelCountOverride = undefined;
  extraFields = {};
});

describe("POST …/claim-requests/{claimId}/approve: xác thực và vai trò", () => {
  it("thiếu token: 401, không mở giao dịch", async () => {
    const res = await approve(null, "104", "301");
    expect(res.status).toBe(401);
    expect(log).toEqual([]);
  });

  it("token hợp lệ nhưng tài khoản không tồn tại: 401", async () => {
    const res = await approve("999", "104", "301");
    expect(res.status).toBe(401);
    expect(log).toEqual([]);
  });

  it.each([
    ["Customer", CUSTOMER],
    ["Agent đã gửi claim", AGENT_A],
    ["Agent khác", AGENT_B],
  ])("%s nhận 403 FORBIDDEN, không đổi gì", async (_name, userId) => {
    const res = await approve(userId, "104", "301");
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
    expect(log).toEqual([]);
    expect(ticketsUntouched()).toBe(true);
    expect(statuses("104")).toEqual({ "301": "PENDING", "302": "PENDING", "303": "PENDING" });
  });

  it.each([
    ["Customer", CUSTOMER],
    ["Agent", AGENT_A],
  ])("%s nhận 403 trước khi kiểm params và body, kể cả khi cả hai sai", async (_name, userId) => {
    const res = await approve(userId, "abc", "0", { agentId: "5" });
    expect(res.status).toBe(403);
    expect(log).toEqual([]);
  });
});

function ticketsUntouched(): boolean {
  return JSON.stringify(tickets) === JSON.stringify(seedTickets());
}

describe("POST …/claim-requests/{claimId}/approve: params và body", () => {
  it.each([["abc"], ["0"], ["01"], ["-1"], ["1.5"], [OVER_MAX_ID]])("ticketId %j: 400 INVALID_REQUEST", async (id) => {
    const res = await approve(ADMIN, id, "301");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_REQUEST");
    expect(log).toEqual([]);
  });

  it.each([["abc"], ["0"], ["01"], ["-1"], ["1.5"], [OVER_MAX_ID]])("claimId %j: 400 INVALID_REQUEST", async (id) => {
    const res = await approve(ADMIN, "104", id);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_REQUEST");
    expect(log).toEqual([]);
  });

  it("params sai được báo trước body sai", async () => {
    const res = await approve(ADMIN, "abc", "301", { agentId: "5" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_REQUEST");
  });

  it("ID lớn nhất của BIGINT UNSIGNED được nhận và truyền xuống dạng chuỗi nguyên vẹn", async () => {
    const res = await approve(ADMIN, MAX_ID, "501");
    expect(res.status).toBe(200);
    expect(approveCalls[0]?.ticketId).toBe(MAX_ID);
    expect(typeof approveCalls[0]?.ticketId).toBe("string");
    expect(typeof approveCalls[0]?.claimId).toBe("string");
  });

  it.each([
    ["không gửi body", undefined],
    ["body {}", {}],
  ])("%s: được chấp nhận", async (_name, body) => {
    const res = await approve(ADMIN, "105", "401", body);
    expect(res.status).toBe(200);
  });

  it.each([
    ["agentId", { agentId: AGENT_B }],
    ["decisionReason", { decisionReason: "Lý do" }],
    ["status", { status: "APPROVED" }],
    ["trường lạ cùng body rỗng hợp lệ", { khac: 1 }],
    ["mảng", []],
  ])("body có %s: 422 VALIDATION_ERROR, không mở giao dịch", async (_name, body) => {
    const res = await approve(ADMIN, "104", "301", body);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(log).toEqual([]);
    expect(statuses("104")).toEqual({ "301": "PENDING", "302": "PENDING", "303": "PENDING" });
  });
});

describe("POST …/claim-requests/{claimId}/approve: 404", () => {
  it("ticket không tồn tại: 404 NOT_FOUND, không khóa claim, không ghi", async () => {
    const res = await approve(ADMIN, "999", "301");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
    expect(log).toEqual(["begin", "lockTicket", "rollback"]);
    expectNothingWritten();
  });

  it("claim không tồn tại: 404 NOT_FOUND, không khóa Agent, không ghi", async () => {
    const res = await approve(ADMIN, "104", "999");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
    expect(log).toEqual(["begin", "lockTicket", "lockClaim", "rollback"]);
    expectNothingWritten();
  });

  it("claim thuộc ticket khác: 404, cùng mã và thông báo với claim không tồn tại, claim đó không đổi", async () => {
    const other = await approve(ADMIN, "104", "401");
    const missing = await approve(ADMIN, "104", "999");
    expect(other.status).toBe(404);
    expect(other.body.error.code).toBe("NOT_FOUND");
    expect(other.body.error.message).toBe(missing.body.error.message);
    expectNothingWritten();
    expect(claimOf("401")?.status).toBe("PENDING");
  });

  it("ticket đúng nhưng claim của ticket khác theo từng cặp (ticketId, claimId): 404", async () => {
    expect((await approve(ADMIN, "105", "301")).status).toBe(404);
    expect((await approve(ADMIN, "104", "401")).status).toBe(404);
    expectNothingWritten();
  });
});

describe("POST …/claim-requests/{claimId}/approve: 409 theo thứ tự D4-A", () => {
  it("ticket đã có người phụ trách và claim đã bị hủy: ALREADY_ASSIGNED, không phải STATE_CONFLICT", async () => {
    const res = await approve(ADMIN, "109", "801");
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("ALREADY_ASSIGNED");
    expect(log).toEqual(["begin", "lockTicket", "lockClaim", "rollback"]);
    expectNothingWritten();
  });

  it("ticket đã có người phụ trách dù claim vẫn PENDING: ALREADY_ASSIGNED, người phụ trách cũ được giữ", async () => {
    const res = await approve(ADMIN, "109", "802");
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("ALREADY_ASSIGNED");
    expect(tickets["109"]?.assignedTo).toBe(AGENT_B);
    expect(claimOf("802")?.status).toBe("PENDING");
    expectNothingWritten();
  });

  it.each([
    ["APPROVED", "601"],
    ["REJECTED", "602"],
    ["CANCELLED", "603"],
  ])("claim đã %s trên ticket chưa gán: STATE_CONFLICT, không khóa Agent, không đổi claim", async (_status, claimId) => {
    const before = { ...claimOf(claimId) };
    const res = await approve(ADMIN, "110", claimId);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STATE_CONFLICT");
    expect(log).toEqual(["begin", "lockTicket", "lockClaim", "rollback"]);
    expect(claimOf(claimId)).toEqual(before);
    expectNothingWritten();
  });

  it.each([
    ["ACCEPTED nhưng không còn OPEN", "106", "701"],
    ["PENDING_REVIEW", "107", "702"],
    ["REJECTED", "108", "703"],
  ])("ticket %s, claim PENDING: STATE_CONFLICT, không ghi", async (_name, ticketId, claimId) => {
    const res = await approve(ADMIN, ticketId, claimId);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STATE_CONFLICT");
    expect(log).toEqual(["begin", "lockTicket", "lockClaim", "rollback"]);
    expect(claimOf(claimId)?.status).toBe("PENDING");
    expectNothingWritten();
  });

  it("gán có điều kiện không khớp dòng nào dù đã qua kiểm tra: 409, rollback, claim giữ PENDING", async () => {
    assignMisses = true;
    const res = await approve(ADMIN, "104", "301");
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STATE_CONFLICT");
    expect(log).toEqual(["begin", "lockTicket", "lockClaim", "lockAgent", "assign", "rollback"]);
    expect(statuses("104")).toEqual({ "301": "PENDING", "302": "PENDING", "303": "PENDING" });
    expect(tickets["104"]?.assignedTo).toBeNull();
    expect(approvals).toEqual([]);
  });

  it("duyệt claim có điều kiện không khớp dòng nào: 409, rollback cả việc gán ticket", async () => {
    approveMisses = true;
    const res = await approve(ADMIN, "104", "301");
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STATE_CONFLICT");
    expect(log).toEqual(["begin", "lockTicket", "lockClaim", "lockAgent", "assign", "approveClaim", "rollback"]);
    expect(tickets["104"]?.assignedTo).toBeNull();
    expect(statuses("104")).toEqual({ "301": "PENDING", "302": "PENDING", "303": "PENDING" });
    expect(cancelCalls).toEqual([]);
    expect(approvals).toEqual([]);
  });
});

describe("POST …/claim-requests/{claimId}/approve: INVALID_AGENT", () => {
  it.each([
    ["Agent INACTIVE", "901"],
    ["user có role CUSTOMER", "902"],
    ["user không tồn tại", "903"],
    ["user có role ADMIN", "904"],
  ])("%s: 422, không có details, rollback và mọi claim giữ PENDING", async (_name, claimId) => {
    const res = await approve(ADMIN, "111", claimId);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("INVALID_AGENT");
    expect(res.body.error.message).toBe(INVALID_AGENT_MESSAGE);
    expect(res.body.error.details).toBeUndefined();
    expect(log).toEqual(["begin", "lockTicket", "lockClaim", "lockAgent", "rollback"]);
    expectNothingWritten();
    expect(tickets["111"]?.assignedTo).toBeNull();
    expect(Object.values(statuses("111"))).toEqual(Array(5).fill("PENDING"));
    expect(claimOf(claimId)?.decisionReason).toBeNull();
  });

  it("sau INVALID_AGENT, claim cạnh tranh hợp lệ của cùng ticket vẫn duyệt được", async () => {
    expect((await approve(ADMIN, "111", "901")).status).toBe(422);
    const res = await approve(ADMIN, "111", "905");
    expect(res.status).toBe(200);
    expect(tickets["111"]?.assignedTo).toBe(AGENT_A);
    // Bốn claim còn lại bị hủy, kể cả claim của Agent không hợp lệ.
    expect(statuses("111")).toEqual({ "901": "CANCELLED", "902": "CANCELLED", "903": "CANCELLED", "904": "CANCELLED", "905": "APPROVED" });
  });
});

describe("POST …/claim-requests/{claimId}/approve: thành công", () => {
  it("200 với { claim, assignment }: claim APPROVED đúng bảy trường, assignment ba trường, ID là chuỗi", async () => {
    const res = await approve(ADMIN, "104", "301");
    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(["data"]);
    expect(Object.keys(res.body.data).sort()).toEqual(["assignment", "claim"]);
    expect(Object.keys(res.body.data.claim).sort()).toEqual(CLAIM_KEYS);
    expect(Object.keys(res.body.data.assignment).sort()).toEqual(["assignedAgentId", "assignedAt", "ticketId"]);
    expect(res.body.data.claim).toEqual({
      id: "301",
      ticketId: "104",
      agentId: AGENT_A,
      status: "APPROVED",
      requestedAt: "2026-12-05T10:00:00.123Z",
      reviewedAt: res.body.data.assignment.assignedAt,
      decisionReason: null,
    });
    expect(res.body.data.assignment).toEqual({
      ticketId: "104",
      assignedAgentId: AGENT_A,
      assignedAt: res.body.data.assignment.assignedAt,
    });
    expect(res.body.data.assignment.assignedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(res.headers.location).toBeUndefined();
  });

  it("Agent được giao là Agent đã gửi claim, không phải Admin hay người gọi", async () => {
    const res = await approve(ADMIN, "104", "302");
    expect(res.status).toBe(200);
    expect(res.body.data.assignment.assignedAgentId).toBe(AGENT_B);
    expect(tickets["104"]?.assignedTo).toBe(AGENT_B);
    expect(assignCalls[0]?.agentId).toBe(AGENT_B);
  });

  it("thứ tự thao tác: khóa ticket, claim, user; gán; duyệt; đọc và hủy claim cạnh tranh; ghi; commit", async () => {
    await approve(ADMIN, "104", "301");
    expect(log).toEqual([
      "begin",
      "lockTicket",
      "lockClaim",
      "lockAgent",
      "assign",
      "approveClaim",
      "findPending",
      "cancelClaims",
      "recordApproval",
      "commit",
    ]);
  });

  it("trạng thái sau commit: ticket được gán, claim thắng APPROVED, claim cạnh tranh CANCELLED với lý do D6", async () => {
    const res = await approve(ADMIN, "104", "301");
    expect(tickets["104"]?.assignedTo).toBe(AGENT_A);
    expect(statuses("104")).toEqual({ "301": "APPROVED", "302": "CANCELLED", "303": "CANCELLED" });
    const at = new Date(res.body.data.assignment.assignedAt);
    for (const id of ["302", "303"]) {
      expect(claimOf(id)?.decisionReason).toBe(CLAIM_CANCELLED_BY_CLAIM_APPROVAL_REASON);
      expect(claimOf(id)?.reviewedAt).toEqual(at);
    }
    expect(CLAIM_CANCELLED_BY_CLAIM_APPROVAL_REASON).toBe("Ticket đã được phân công cho Agent khác.");
    expect(claimOf("301")?.decisionReason).toBeNull();
  });

  it("claim của ticket khác và ticket khác không bị đổi", async () => {
    await approve(ADMIN, "104", "301");
    expect(claimOf("401")?.status).toBe("PENDING");
    expect(tickets["105"]?.assignedTo).toBeNull();
    expect(cancelCalls[0]?.claimIds).toEqual(["302", "303"]);
  });

  it("claim thắng được duyệt trước khi hủy: claim thắng không nằm trong danh sách bị hủy", async () => {
    await approve(ADMIN, "104", "302");
    expect(cancelCalls[0]?.claimIds).toEqual(["301", "303"]);
    expect(log.indexOf("approveClaim")).toBeLessThan(log.indexOf("findPending"));
  });

  it("một mốc thời gian duy nhất cho gán, duyệt, hủy, ghi và response", async () => {
    const res = await approve(ADMIN, "104", "301");
    const at = assignCalls[0]!.assignedAt;
    expect(approveCalls[0]?.approvedAt).toBe(at);
    expect(cancelCalls[0]?.at).toBe(at);
    expect(approvals[0]?.approvedAt).toBe(at);
    expect(res.body.data.assignment.assignedAt).toBe(at.toISOString());
    expect(res.body.data.claim.reviewedAt).toBe(at.toISOString());
    expect(at.getTime()).toBeGreaterThanOrEqual(NOW.getTime());
  });

  it("người thực hiện là Admin đã xác thực ở mọi lần ghi", async () => {
    await approve(ADMIN, "104", "301");
    expect(approveCalls[0]?.adminId).toBe(ADMIN);
    expect(cancelCalls[0]?.adminId).toBe(ADMIN);
    expect(approvals[0]?.adminId).toBe(ADMIN);
  });

  it("dữ liệu ghi: claim thắng, Agent nhận, bộ sự kiện đúng thứ tự D7", async () => {
    await approve(ADMIN, "104", "301");
    expect(approvals).toHaveLength(1);
    const record = approvals[0]!;
    expect(record).toMatchObject({ ticketId: "104", claimId: "301", agentId: AGENT_A, adminId: ADMIN });
    expect(record.events.map((event) => event.eventType)).toEqual([
      "CLAIM_APPROVED",
      "TICKET_ASSIGNED",
      "CLAIM_CANCELLED",
      "CLAIM_CANCELLED",
    ]);
    expect(record.events[0]).toEqual({
      eventType: "CLAIM_APPROVED",
      beforeData: { claimStatus: "PENDING" },
      afterData: { claimStatus: "APPROVED" },
      metadata: { claimRequestId: "301", agentId: AGENT_A },
    });
    expect(record.events[1]).toEqual({
      eventType: "TICKET_ASSIGNED",
      beforeData: { assignedAgentId: null },
      afterData: { assignedAgentId: AGENT_A },
      metadata: { source: "CLAIM_APPROVAL", claimRequestId: "301", cancelledClaimCount: 2 },
    });
    expect(record.events.slice(2).map((event) => event.metadata)).toEqual([
      { claimRequestId: "302" },
      { claimRequestId: "303" },
    ]);
    for (const event of record.events.slice(2)) {
      expect(event.beforeData).toEqual({ claimStatus: "PENDING" });
      expect(event.afterData).toEqual({ claimStatus: "CANCELLED" });
    }
  });

  it("sự kiện không chứa lý do hệ thống hay dữ liệu nhập của người dùng", async () => {
    await approve(ADMIN, "104", "301");
    expect(JSON.stringify(approvals[0]?.events)).not.toContain(CLAIM_CANCELLED_BY_CLAIM_APPROVAL_REASON);
    expect(JSON.stringify(approvals[0]?.events)).not.toContain("decisionReason");
  });

  it("đúng một thông báo cho Agent được duyệt, câu chung, không chép tiêu đề hay mô tả ticket", async () => {
    await approve(ADMIN, "104", "302");
    expect(approvals).toHaveLength(1);
    expect(approvals[0]?.agentId).toBe(AGENT_B);
    expect(approvals[0]?.notification).toEqual({
      title: "Bạn được phân công một ticket",
      body: "Ticket #104 đã được phân công cho bạn.",
    });
  });

  it("không có claim cạnh tranh: không gọi hủy, chỉ hai sự kiện", async () => {
    const res = await approve(ADMIN, "105", "401");
    expect(res.status).toBe(200);
    expect(cancelCalls).toEqual([]);
    expect(log).toEqual([
      "begin",
      "lockTicket",
      "lockClaim",
      "lockAgent",
      "assign",
      "approveClaim",
      "findPending",
      "recordApproval",
      "commit",
    ]);
    expect(approvals[0]?.events.map((event) => event.eventType)).toEqual(["CLAIM_APPROVED", "TICKET_ASSIGNED"]);
    expect(approvals[0]?.events[1]?.metadata).toMatchObject({ cancelledClaimCount: 0 });
  });

  it("không rò trường nội bộ dù repository trả thừa", async () => {
    extraFields = { reviewedByUserId: "4", internalNote: "bí mật", pendingMarker: 1 };
    const res = await approve(ADMIN, "104", "301");
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data.claim).sort()).toEqual(CLAIM_KEYS);
    expect(JSON.stringify(res.body)).not.toContain("bí mật");
    expect(JSON.stringify(res.body)).not.toContain("reviewedByUserId");
  });
});

describe("POST …/claim-requests/{claimId}/approve: sau khi đã duyệt", () => {
  it("duyệt lại cùng claim: ALREADY_ASSIGNED, không ghi thêm", async () => {
    expect((await approve(ADMIN, "104", "301")).status).toBe(200);
    const writes = approvals.length;
    const second = await approve(ADMIN, "104", "301");
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("ALREADY_ASSIGNED");
    expect(approvals).toHaveLength(writes);
  });

  it("duyệt claim cạnh tranh đã bị hủy: ALREADY_ASSIGNED, người phụ trách và claim giữ nguyên", async () => {
    expect((await approve(ADMIN, "104", "301")).status).toBe(200);
    const res = await approve(ADMIN, "104", "302");
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("ALREADY_ASSIGNED");
    expect(tickets["104"]?.assignedTo).toBe(AGENT_A);
    expect(claimOf("302")?.status).toBe("CANCELLED");
    expect(claimOf("302")?.decisionReason).toBe(CLAIM_CANCELLED_BY_CLAIM_APPROVAL_REASON);
  });
});

describe("POST …/claim-requests/{claimId}/approve: lỗi ghi bắt buộc", () => {
  it("số claim bị hủy không khớp danh sách: 500 đã lọc, rollback toàn bộ", async () => {
    cancelCountOverride = 1;
    const res = await approve(ADMIN, "104", "301");
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("INTERNAL_ERROR");
    expect(log.at(-1)).toBe("rollback");
    expect(approvals).toEqual([]);
    expect(tickets["104"]?.assignedTo).toBeNull();
    expect(statuses("104")).toEqual({ "301": "PENDING", "302": "PENDING", "303": "PENDING" });
  });

  it("ghi lịch sử, sự kiện hoặc thông báo thất bại: 500 đã lọc, rollback, ticket chưa gán, mọi claim PENDING", async () => {
    recordError = new Error("INSERT INTO user_notifications: bí mật");
    const res = await approve(ADMIN, "104", "301");
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(res.body)).not.toContain("bí mật");
    expect(JSON.stringify(res.body)).not.toContain("INSERT");
    expect(log).toEqual([
      "begin",
      "lockTicket",
      "lockClaim",
      "lockAgent",
      "assign",
      "approveClaim",
      "findPending",
      "cancelClaims",
      "recordApproval",
      "rollback",
    ]);
    expect(tickets["104"]?.assignedTo).toBeNull();
    expect(statuses("104")).toEqual({ "301": "PENDING", "302": "PENDING", "303": "PENDING" });
    expect(claimOf("301")).toMatchObject({ reviewedAt: null, decisionReason: null });
    expect(claimOf("302")).toMatchObject({ reviewedAt: null, decisionReason: null });
  });

  it("sau khi rollback, request bình thường trên cùng claim thành công", async () => {
    recordError = new Error("lỗi ghi");
    expect((await approve(ADMIN, "104", "301")).status).toBe(500);
    recordError = undefined;
    const retry = await approve(ADMIN, "104", "301");
    expect(retry.status).toBe(200);
    expect(statuses("104")).toEqual({ "301": "APPROVED", "302": "CANCELLED", "303": "CANCELLED" });
  });
});
