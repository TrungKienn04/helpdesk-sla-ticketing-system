// Mức kiểm: API trong tiến trình bằng supertest trên createApp thật (xác thực, vai trò, validate params/body, service,
// controller, error handler). Repository ticket là bản giả có giao dịch mô phỏng (ghi tạm, commit hoặc rollback);
// JWT là thật.
// Chưa chạm MySQL: khóa hàng thật (FOR UPDATE kèm ticket_id), cập nhật có điều kiện, cạnh tranh giữa hai request, rollback
// thật của InnoDB và nội dung sự kiện/thông báo được repository thật ghi cần kiểm trên MySQL (suite riêng, chưa được duyệt).
// Bản giả chỉ cho thấy service gọi các thao tác đúng thứ tự, truyền đúng tham số và rollback khi một lần ghi lỗi. Sự kiện
// CLAIM_REJECTED do repository thật dựng nên test này không kiểm được việc nó không chứa decisionReason.
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository } from "../../src/modules/auth/auth.repository.js";
import type {
  ClaimDecisionOps,
  ClaimRecord,
  ClaimRejectionInput,
  ClaimStatus,
  TicketRepository,
} from "../../src/modules/tickets/ticket.repository.js";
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
const ADMIN = "4";
const ACCOUNTS: Record<string, Role> = {
  [CUSTOMER]: "CUSTOMER",
  [AGENT_A]: "AGENT",
  [AGENT_B]: "AGENT",
  [ADMIN]: "ADMIN",
};
const MAX_ID = "18446744073709551615";
const OVER_MAX_ID = "18446744073709551616";
const REASON = "Đã chọn Agent khác phù hợp với yêu cầu.";
const NOTIFICATION_BODY = "Yêu cầu nhận ticket của bạn đã bị từ chối.";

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

interface ClaimRow {
  id: string;
  ticketId: string;
  agentId: string;
  status: ClaimStatus;
  requestedAt: Date;
  reviewedAt: Date | null;
  decisionReason: string | null;
}

// Trạng thái ticket cố ý khác nhau: reject không được kiểm trạng thái hay người phụ trách của ticket.
const TICKET_IDS = ["104", "105", "106", MAX_ID];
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
  row("303", "104", AGENT_A, "APPROVED"),
  row("304", "104", AGENT_A, "REJECTED"),
  row("305", "104", AGENT_A, "CANCELLED"),
  row("401", "105", AGENT_A, "PENDING"),
  row("402", "106", AGENT_B, "PENDING"),
  row("501", MAX_ID, AGENT_A, "PENDING"),
];

let claims: ClaimRow[];
let log: string[];
let rejections: ClaimRejectionInput[];
let events: ClaimRejectionInput[];
let clock: number;
let eventError: Error | undefined;
// true: cập nhật có điều kiện không khớp dòng nào dù claim đang PENDING lúc khóa.
let updateMissesRow: boolean;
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
    throw new Error("Reject claim không được mở giao dịch ghi ticket.");
  },
  async inAssignmentTransaction() {
    throw new Error("Reject claim không được mở giao dịch phân công.");
  },
  async inClaimTransaction() {
    throw new Error("Reject claim không được mở giao dịch tạo claim.");
  },
  async findReadableFacts() {
    throw new Error("Reject claim không được kiểm phạm vi đọc của Agent.");
  },
  async findDetail() {
    throw new Error("Reject claim không được đọc chi tiết ticket.");
  },
  async findPage() {
    throw new Error("Reject claim không được liệt kê ticket.");
  },
  async findClaimPage() {
    throw new Error("Reject claim không được liệt kê claim của Agent.");
  },
  async findTicketClaimPage() {
    throw new Error("Reject claim không được liệt kê claim của ticket.");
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
    const staged = new Map<string, ClaimRow>();
    const stagedEvents: ClaimRejectionInput[] = [];
    const current = (id: string) => staged.get(id) ?? claims.find((claim) => claim.id === id);
    const ops: ClaimDecisionOps = {
      async lockTicketForClaimDecision(ticketId) {
        log.push("lockTicket");
        // Chỉ cần ticket tồn tại: reject không đọc trạng thái hay người phụ trách. Giá trị trả về cố ý đa dạng.
        if (!TICKET_IDS.includes(ticketId)) return null;
        return { intakeStatus: "ACCEPTED", processingStatus: "IN_PROGRESS", assignedAgentId: AGENT_B };
      },
      async lockClaim(ticketId, claimId) {
        log.push("lockClaim");
        const found = current(claimId);
        // Điều kiện ticket_id nằm trong truy vấn khóa: claim của ticket khác coi như không tồn tại.
        return found && found.ticketId === ticketId ? { agentId: found.agentId, status: found.status } : null;
      },
      async rejectClaimIfPending(input) {
        log.push("rejectClaim");
        rejections.push(input);
        const found = current(input.claimId);
        if (updateMissesRow || !found || found.ticketId !== input.ticketId || found.status !== "PENDING") return null;
        const updated: ClaimRow = {
          ...found,
          status: "REJECTED",
          reviewedAt: input.decidedAt,
          decisionReason: input.decisionReason,
        };
        staged.set(updated.id, updated);
        return { ...toRecord(updated), ...extraFields } as ClaimRecord;
      },
      async recordClaimRejected(input) {
        log.push("recordEvent");
        events.push(input);
        if (eventError) throw eventError;
        stagedEvents.push(input);
      },
      // Reject không được dùng các thao tác của duyệt claim.
      async lockAgentForClaimDecision() {
        throw new Error("Reject không được khóa Agent.");
      },
      async assignIfUnassigned() {
        throw new Error("Reject không được gán ticket.");
      },
      async approveClaimIfPending() {
        throw new Error("Reject không được duyệt claim.");
      },
      async findPendingClaimIds() {
        throw new Error("Reject không được đọc claim cạnh tranh.");
      },
      async cancelClaims() {
        throw new Error("Reject không được hủy claim khác.");
      },
      async recordClaimApproval() {
        throw new Error("Reject không được ghi phân công.");
      },
    };
    try {
      const result = await run(ops);
      claims = claims.map((claim) => staged.get(claim.id) ?? claim);
      log.push("commit");
      return result;
    } catch (error) {
      log.push("rollback");
      throw error;
    }
  },
};

// Mỗi lần gọi now() tăng 1 ms: nếu service lấy mốc hai lần thì claim, sự kiện và thông báo sẽ lệch nhau.
const app = () =>
  createApp({
    authConfig: config,
    authRepository,
    slaRepository: unusedSlaRepository,
    ticketRepository: repository,
    now: () => new Date(NOW.getTime() + clock++),
  });
const bearer = async (userId: string) => `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`;
const rejectUrl = (ticketId: string, claimId: string) => `/api/v1/tickets/${ticketId}/claim-requests/${claimId}/reject`;

async function reject(userId: string | null, ticketId: string, claimId: string, body?: unknown) {
  let call = request(app()).post(rejectUrl(ticketId, claimId));
  if (userId) call = call.set("Authorization", await bearer(userId));
  return body === undefined ? call : call.send(body as object);
}

const stored = (id: string) => claims.find((claim) => claim.id === id);
const CLAIM_KEYS = ["agentId", "decisionReason", "id", "requestedAt", "reviewedAt", "status", "ticketId"];

beforeEach(() => {
  claims = seedClaims();
  log = [];
  rejections = [];
  events = [];
  clock = 0;
  eventError = undefined;
  updateMissesRow = false;
  extraFields = {};
});

describe("POST …/claim-requests/{claimId}/reject: xác thực và vai trò", () => {
  it("thiếu token: 401, không mở giao dịch", async () => {
    const res = await reject(null, "104", "301", { decisionReason: REASON });
    expect(res.status).toBe(401);
    expect(log).toEqual([]);
  });

  it("token hợp lệ nhưng tài khoản không tồn tại: 401", async () => {
    const res = await reject("999", "104", "301", { decisionReason: REASON });
    expect(res.status).toBe(401);
    expect(log).toEqual([]);
  });

  it.each([
    ["Customer", CUSTOMER],
    ["Agent đã gửi claim", AGENT_A],
    ["Agent khác", AGENT_B],
  ])("%s nhận 403 FORBIDDEN, claim không đổi", async (_name, userId) => {
    const res = await reject(userId, "104", "301", { decisionReason: REASON });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
    expect(log).toEqual([]);
    expect(stored("301")?.status).toBe("PENDING");
  });

  it.each([
    ["Customer", CUSTOMER],
    ["Agent", AGENT_A],
  ])("%s nhận 403 trước khi kiểm params và body, kể cả khi cả hai sai", async (_name, userId) => {
    const res = await reject(userId, "abc", "0", { decisionReason: "", thua: 1 });
    expect(res.status).toBe(403);
    expect(log).toEqual([]);
  });
});

describe("POST …/claim-requests/{claimId}/reject: params", () => {
  it.each([["abc"], ["0"], ["01"], ["-1"], ["1.5"], [OVER_MAX_ID]])("ticketId %j: 400 INVALID_REQUEST", async (id) => {
    const res = await reject(ADMIN, id, "301", { decisionReason: REASON });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_REQUEST");
    expect(log).toEqual([]);
  });

  it.each([["abc"], ["0"], ["01"], ["-1"], ["1.5"], [OVER_MAX_ID]])("claimId %j: 400 INVALID_REQUEST", async (id) => {
    const res = await reject(ADMIN, "104", id, { decisionReason: REASON });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_REQUEST");
    expect(log).toEqual([]);
  });

  it("params sai được báo trước body sai", async () => {
    const res = await reject(ADMIN, "abc", "301", { decisionReason: "" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_REQUEST");
    expect(log).toEqual([]);
  });

  it("ID lớn nhất của BIGINT UNSIGNED được nhận và truyền xuống dạng chuỗi nguyên vẹn", async () => {
    const res = await reject(ADMIN, MAX_ID, "501", { decisionReason: REASON });
    expect(res.status).toBe(200);
    expect(rejections[0]?.ticketId).toBe(MAX_ID);
    expect(typeof rejections[0]?.ticketId).toBe("string");
    expect(typeof rejections[0]?.claimId).toBe("string");
  });
});

describe("POST …/claim-requests/{claimId}/reject: body (decisionReason bắt buộc)", () => {
  it.each([
    ["không gửi body", undefined],
    ["body {}", {}],
    ["chuỗi rỗng", { decisionReason: "" }],
    ["chỉ khoảng trắng", { decisionReason: "   \t\n " }],
    ["null", { decisionReason: null }],
    ["số", { decisionReason: 123 }],
    ["mảng", { decisionReason: ["lý do"] }],
    ["object", { decisionReason: { text: "lý do" } }],
    ["trường ngoài hợp đồng", { decisionReason: REASON, status: "APPROVED" }],
    ["tên trường sai", { reason: REASON }],
  ])("%s: 422 VALIDATION_ERROR, không mở giao dịch", async (_name, body) => {
    const res = await reject(ADMIN, "104", "301", body);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(log).toEqual([]);
    expect(stored("301")?.status).toBe("PENDING");
  });

  it("thiếu lý do có chi tiết lỗi ở trường decisionReason", async () => {
    const res = await reject(ADMIN, "104", "301", {});
    expect(JSON.stringify(res.body.error.details)).toContain("decisionReason");
  });

  it("lý do được trim trước khi lưu và truyền xuống", async () => {
    const res = await reject(ADMIN, "104", "301", { decisionReason: "  \n Đã chọn Agent khác.  \t" });
    expect(res.status).toBe(200);
    expect(rejections[0]?.decisionReason).toBe("Đã chọn Agent khác.");
    expect(res.body.data.decisionReason).toBe("Đã chọn Agent khác.");
  });

  it("biên 4.000 code point: đúng 4.000 được, 4.001 bị 422", async () => {
    expect((await reject(ADMIN, "104", "301", { decisionReason: "a".repeat(4000) })).status).toBe(200);
    expect((await reject(ADMIN, "104", "302", { decisionReason: "a".repeat(4001) })).status).toBe(422);
    expect(stored("302")?.status).toBe("PENDING");
  });

  it("đếm theo code point chứ không theo đơn vị UTF-16: 4.000 ký tự ngoài BMP được, 4.001 bị 422", async () => {
    expect((await reject(ADMIN, "104", "301", { decisionReason: "😀".repeat(4000) })).status).toBe(200);
    expect((await reject(ADMIN, "104", "302", { decisionReason: "😀".repeat(4001) })).status).toBe(422);
  });

  it("khoảng trắng hai đầu không tính vào giới hạn", async () => {
    const res = await reject(ADMIN, "104", "301", { decisionReason: ` ${"a".repeat(4000)} ` });
    expect(res.status).toBe(200);
    expect(rejections[0]?.decisionReason).toHaveLength(4000);
  });
});

describe("POST …/claim-requests/{claimId}/reject: 404", () => {
  it("ticket không tồn tại: 404 NOT_FOUND, không khóa claim, không ghi", async () => {
    const res = await reject(ADMIN, "999", "301", { decisionReason: REASON });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
    expect(log).toEqual(["begin", "lockTicket", "rollback"]);
    expect(rejections).toEqual([]);
    expect(stored("301")?.status).toBe("PENDING");
  });

  it("claim không tồn tại: 404 NOT_FOUND, không ghi", async () => {
    const res = await reject(ADMIN, "104", "999", { decisionReason: REASON });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
    expect(log).toEqual(["begin", "lockTicket", "lockClaim", "rollback"]);
    expect(rejections).toEqual([]);
    expect(events).toEqual([]);
  });

  it("claim thuộc ticket khác: 404, cùng mã với claim không tồn tại và claim đó không bị đổi", async () => {
    const other = await reject(ADMIN, "104", "401", { decisionReason: REASON });
    const missing = await reject(ADMIN, "104", "999", { decisionReason: REASON });
    expect(other.status).toBe(404);
    expect(other.body.error.code).toBe("NOT_FOUND");
    expect(other.body.error.message).toBe(missing.body.error.message);
    expect(rejections).toEqual([]);
    expect(stored("401")?.status).toBe("PENDING");
    expect(stored("401")?.decisionReason).toBeNull();
  });

  it("ticket đúng nhưng claim của ticket đúng khác: 404 theo từng cặp (ticketId, claimId)", async () => {
    expect((await reject(ADMIN, "105", "301", { decisionReason: REASON })).status).toBe(404);
    expect((await reject(ADMIN, "106", "401", { decisionReason: REASON })).status).toBe(404);
    expect(stored("301")?.status).toBe("PENDING");
    expect(stored("401")?.status).toBe("PENDING");
  });
});

describe("POST …/claim-requests/{claimId}/reject: 409", () => {
  it.each([
    ["APPROVED", "303"],
    ["REJECTED", "304"],
    ["CANCELLED", "305"],
  ])("claim đã %s: 409 STATE_CONFLICT, không ghi và không đổi claim", async (_status, claimId) => {
    const before = { ...stored(claimId) };
    const res = await reject(ADMIN, "104", claimId, { decisionReason: REASON });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STATE_CONFLICT");
    expect(log).toEqual(["begin", "lockTicket", "lockClaim", "rollback"]);
    expect(rejections).toEqual([]);
    expect(events).toEqual([]);
    expect(stored(claimId)).toEqual(before);
  });

  it("reject hai lần: lần hai nhận 409, lý do lần đầu được giữ nguyên", async () => {
    expect((await reject(ADMIN, "104", "301", { decisionReason: "Lý do lần đầu." })).status).toBe(200);
    const second = await reject(ADMIN, "104", "301", { decisionReason: "Lý do lần hai." });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("STATE_CONFLICT");
    expect(stored("301")?.decisionReason).toBe("Lý do lần đầu.");
    expect(events).toHaveLength(1);
  });

  it("cập nhật có điều kiện không khớp dòng nào dù claim PENDING lúc khóa: 409, rollback, không ghi sự kiện", async () => {
    updateMissesRow = true;
    const res = await reject(ADMIN, "104", "301", { decisionReason: REASON });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("STATE_CONFLICT");
    expect(log).toEqual(["begin", "lockTicket", "lockClaim", "rejectClaim", "rollback"]);
    expect(events).toEqual([]);
    expect(stored("301")?.status).toBe("PENDING");
  });
});

describe("POST …/claim-requests/{claimId}/reject: thành công", () => {
  it("200 với Claim ở REJECTED, đúng bảy trường, ID dạng chuỗi, thời điểm ISO UTC", async () => {
    const res = await reject(ADMIN, "104", "301", { decisionReason: REASON });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(["data"]);
    expect(Object.keys(res.body.data).sort()).toEqual(CLAIM_KEYS);
    expect(res.body.data).toEqual({
      id: "301",
      ticketId: "104",
      agentId: AGENT_A,
      status: "REJECTED",
      requestedAt: "2026-12-05T10:00:00.123Z",
      reviewedAt: res.body.data.reviewedAt,
      decisionReason: REASON,
    });
    expect(res.body.data.reviewedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(res.headers.location).toBeUndefined();
  });

  it("thứ tự thao tác: khóa ticket, khóa claim, cập nhật, ghi sự kiện và thông báo, rồi commit", async () => {
    await reject(ADMIN, "104", "301", { decisionReason: REASON });
    expect(log).toEqual(["begin", "lockTicket", "lockClaim", "rejectClaim", "recordEvent", "commit"]);
  });

  it("claim, sự kiện và thông báo dùng cùng một dữ liệu và cùng một mốc thời gian", async () => {
    const res = await reject(ADMIN, "104", "301", { decisionReason: REASON });
    expect(rejections).toHaveLength(1);
    expect(events).toHaveLength(1);
    expect(events[0]).toBe(rejections[0]);
    const input = rejections[0]!;
    expect(input).toMatchObject({ ticketId: "104", claimId: "301", adminId: ADMIN, decisionReason: REASON });
    expect(res.body.data.reviewedAt).toBe(input.decidedAt.toISOString());
    // Xác thực cũng gọi now() nên không so với giá trị cố định. Chỉ cần mốc nằm sau NOW và là một đối tượng duy nhất
    // cho cả claim lẫn sự kiện (đã kiểm ở trên: events[0] và rejections[0] là cùng một input).
    expect(input.decidedAt.getTime()).toBeGreaterThanOrEqual(NOW.getTime());
  });

  it("người nhận thông báo là Agent gửi claim, không phải Admin hay Agent khác", async () => {
    await reject(ADMIN, "104", "302", { decisionReason: REASON });
    expect(rejections[0]?.agentId).toBe(AGENT_B);
    expect(rejections[0]?.adminId).toBe(ADMIN);
  });

  it("thông báo dùng câu chung, không chép lý do, tiêu đề hay mô tả ticket", async () => {
    await reject(ADMIN, "104", "301", { decisionReason: "Lý do riêng tư không được lộ ra." });
    const { notification } = rejections[0]!;
    expect(notification.body).toBe(NOTIFICATION_BODY);
    expect(JSON.stringify(notification)).not.toContain("riêng tư");
    expect(JSON.stringify(notification)).not.toContain("104");
  });

  it("chỉ claim được chọn đổi trạng thái: claim PENDING khác trên cùng ticket giữ nguyên", async () => {
    await reject(ADMIN, "104", "301", { decisionReason: REASON });
    expect(stored("301")?.status).toBe("REJECTED");
    expect(stored("302")?.status).toBe("PENDING");
    expect(stored("401")?.status).toBe("PENDING");
  });

  it("không phụ thuộc trạng thái hay người phụ trách của ticket (ticket đã có assignee vẫn reject được claim PENDING)", async () => {
    const res = await reject(ADMIN, "104", "301", { decisionReason: REASON });
    expect(res.status).toBe(200);
  });

  it("không rò trường nội bộ dù repository trả thừa", async () => {
    extraFields = { reviewedByUserId: "4", internalNote: "bí mật", pendingMarker: 1, updatedAt: new Date() };
    const res = await reject(ADMIN, "104", "301", { decisionReason: REASON });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data).sort()).toEqual(CLAIM_KEYS);
    expect(JSON.stringify(res.body)).not.toContain("bí mật");
    expect(JSON.stringify(res.body)).not.toContain("reviewedByUserId");
  });
});

describe("POST …/claim-requests/{claimId}/reject: lỗi ghi bắt buộc", () => {
  it("ghi sự kiện hoặc thông báo thất bại: 500 đã lọc, rollback và claim vẫn PENDING", async () => {
    eventError = new Error("INSERT INTO user_notifications: bí mật");
    const res = await reject(ADMIN, "104", "301", { decisionReason: REASON });
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(res.body)).not.toContain("bí mật");
    expect(JSON.stringify(res.body)).not.toContain("INSERT");
    expect(log).toEqual(["begin", "lockTicket", "lockClaim", "rejectClaim", "recordEvent", "rollback"]);
    expect(stored("301")).toMatchObject({ status: "PENDING", reviewedAt: null, decisionReason: null });
  });

  it("sau khi rollback, request bình thường trên cùng claim thành công", async () => {
    eventError = new Error("lỗi ghi");
    expect((await reject(ADMIN, "104", "301", { decisionReason: REASON })).status).toBe(500);
    eventError = undefined;
    const retry = await reject(ADMIN, "104", "301", { decisionReason: REASON });
    expect(retry.status).toBe(200);
    expect(stored("301")?.status).toBe("REJECTED");
  });
});
