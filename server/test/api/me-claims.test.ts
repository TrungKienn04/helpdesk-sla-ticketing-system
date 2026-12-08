// Mức kiểm: API trong tiến trình bằng supertest trên createApp thật (xác thực, vai trò, validate query, service,
// mapper, error handler). Repository ticket là bản giả ghi lại tham số nhận được; JWT là thật.
// Chưa chạm MySQL: việc lọc thật theo agentId/status/ticketId, total cùng snapshot và phá hòa theo id
// cần kiểm trên MySQL (suite riêng, chưa được duyệt).
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository } from "../../src/modules/auth/auth.repository.js";
import type { ClaimListQuery, ClaimPage, ClaimRecord, TicketRepository } from "../../src/modules/tickets/ticket.repository.js";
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
const ACCOUNTS: Record<string, Role> = { [CUSTOMER]: "CUSTOMER", [AGENT_A]: "AGENT", [AGENT_B]: "AGENT", [ADMIN]: "ADMIN" };
const URL = "/api/v1/me/claim-requests";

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

let claimCalls: { agentId: string; query: ClaimListQuery }[];
// Mọi lời gọi khác (kiểm quyền ticket, tra ticket, ghi) đều bị ghi lại và phải rỗng.
let otherCalls: string[];
let nextPage: ClaimPage;

const repository: TicketRepository = {
  async inTransaction() {
    otherCalls.push("inTransaction");
    throw new Error("Đọc claim không được mở giao dịch ghi.");
  },
  async inAssignmentTransaction() {
    otherCalls.push("inAssignmentTransaction");
    throw new Error("Đọc claim không được mở giao dịch phân công.");
  },
  async inClaimTransaction() {
    otherCalls.push("inClaimTransaction");
    throw new Error("Đọc claim không được mở giao dịch claim.");
  },
  async findReadableFacts() {
    otherCalls.push("findReadableFacts");
    throw new Error("Đọc claim không được kiểm quyền đọc ticket.");
  },
  async findDetail() {
    otherCalls.push("findDetail");
    return null;
  },
  async findPage() {
    otherCalls.push("findPage");
    throw new Error("Đọc claim không được liệt kê ticket.");
  },
  async findClaimPage(agentId, query) {
    claimCalls.push({ agentId, query });
    return nextPage;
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
    otherCalls.push("inClaimDecisionTransaction");
    throw new Error("Đọc claim của Agent không được quyết định claim.");
  },
  async findTicketClaimPage() {
    otherCalls.push("findTicketClaimPage");
    throw new Error("Đọc claim của Agent không được đọc claim của ticket.");
  },
};

const app = () =>
  createApp({ authConfig: config, authRepository, slaRepository: unusedSlaRepository, ticketRepository: repository, now: () => NOW });
const bearer = async (userId: string) => `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`;

async function get(userId: string | null, query = "") {
  const call = request(app()).get(`${URL}${query}`);
  return userId ? call.set("Authorization", await bearer(userId)) : call;
}

const claim = (id: string, overrides: Partial<ClaimRecord> = {}): ClaimRecord => ({
  id,
  ticketId: "104",
  agentId: AGENT_A,
  status: "PENDING",
  requestedAt: new Date("2026-12-05T10:00:00.123Z"),
  reviewedAt: null,
  decisionReason: null,
  ...overrides,
});

beforeEach(() => {
  claimCalls = [];
  otherCalls = [];
  nextPage = { items: [], total: 0 };
});

describe("GET /api/v1/me/claim-requests: xác thực và vai trò", () => {
  it("thiếu token: 401, không gọi repository", async () => {
    const res = await get(null);
    expect(res.status).toBe(401);
    expect(claimCalls).toEqual([]);
  });

  it.each([
    ["Customer", CUSTOMER],
    ["Admin", ADMIN],
  ])("%s nhận 403 và không gọi repository", async (_name, userId) => {
    const res = await get(userId);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
    expect(claimCalls).toEqual([]);
  });

  it.each([
    ["Customer", CUSTOMER],
    ["Admin", ADMIN],
  ])("%s nhận 403 trước khi kiểm query, kể cả query sai", async (_name, userId) => {
    const res = await get(userId, "?status=SAI&agentId=9&page=0");
    expect(res.status).toBe(403);
    expect(claimCalls).toEqual([]);
  });

  it("token hợp lệ nhưng tài khoản không tồn tại: 401", async () => {
    const res = await get("999");
    expect(res.status).toBe(401);
    expect(claimCalls).toEqual([]);
  });
});

describe("GET /api/v1/me/claim-requests: danh tính và phạm vi", () => {
  it("Agent A và Agent B truyền đúng danh tính của chính mình xuống repository", async () => {
    await get(AGENT_A);
    await get(AGENT_B);
    expect(claimCalls.map((call) => call.agentId)).toEqual([AGENT_A, AGENT_B]);
  });

  it.each(["?agentId=5", `?agentId=${AGENT_A}`, "?agentId=", "?userId=5", "?sort=requestedAt:asc", "?relation=ASSIGNED_TO_ME"])(
    "tham số ngoài hợp đồng %s: 400 INVALID_REQUEST, không gọi repository",
    async (query) => {
      const res = await get(AGENT_A, query);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("INVALID_REQUEST");
      expect(claimCalls).toEqual([]);
    },
  );

  it("không tra ticket và không kiểm quyền đọc ticket, kể cả khi lọc theo ticketId", async () => {
    nextPage = { items: [claim("301")], total: 1 };
    const res = await get(AGENT_A, "?ticketId=104");
    expect(res.status).toBe(200);
    // findReadableFacts, findDetail, findPage đều ném hoặc ghi lại: không được gọi.
    expect(otherCalls).toEqual([]);
  });

  it("claim của mình vẫn trả về dù detail ticket tương ứng sẽ là 404 (bản giả luôn không tìm thấy ticket)", async () => {
    nextPage = { items: [claim("301", { status: "CANCELLED", decisionReason: "Ticket đã được phân công trực tiếp." })], total: 1 };
    const res = await get(AGENT_A);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(otherCalls).toEqual([]);
  });
});

describe("GET /api/v1/me/claim-requests: response", () => {
  it("trả đúng bảy trường, ID là chuỗi, ngày ISO UTC, null giữ nguyên", async () => {
    nextPage = {
      items: [
        claim("302", { status: "PENDING" }),
        claim("301", {
          status: "REJECTED",
          reviewedAt: new Date("2026-12-06T07:30:00.000Z"),
          decisionReason: "Đã có Agent phù hợp hơn.",
        }),
      ],
      total: 2,
    };
    const res = await get(AGENT_A);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      data: [
        {
          id: "302",
          ticketId: "104",
          agentId: AGENT_A,
          status: "PENDING",
          requestedAt: "2026-12-05T10:00:00.123Z",
          reviewedAt: null,
          decisionReason: null,
        },
        {
          id: "301",
          ticketId: "104",
          agentId: AGENT_A,
          status: "REJECTED",
          requestedAt: "2026-12-05T10:00:00.123Z",
          reviewedAt: "2026-12-06T07:30:00.000Z",
          decisionReason: "Đã có Agent phù hợp hơn.",
        },
      ],
      pagination: { page: 1, pageSize: 20, total: 2 },
    });
    for (const item of res.body.data) expect(Object.keys(item).sort()).toEqual(
      ["agentId", "decisionReason", "id", "requestedAt", "reviewedAt", "status", "ticketId"],
    );
  });

  it("không rò trường nội bộ dù repository trả thừa trường", async () => {
    const leaky = { ...claim("301"), reviewedByUserId: "4", pendingMarker: 1, createdAt: new Date(), ticket: { subject: "bí mật" } };
    nextPage = { items: [leaky as ClaimRecord], total: 1 };
    const res = await get(AGENT_A);
    expect(Object.keys(res.body.data[0]).sort()).toEqual(
      ["agentId", "decisionReason", "id", "requestedAt", "reviewedAt", "status", "ticketId"],
    );
    expect(JSON.stringify(res.body)).not.toContain("bí mật");
  });

  it("không có claim khớp: 200 với data rỗng, total 0 (cùng kết quả cho mọi ticketId)", async () => {
    const bodies = [];
    for (const query of ["", "?ticketId=104", "?ticketId=999999", "?status=APPROVED"]) {
      const res = await get(AGENT_A, query);
      expect(res.status).toBe(200);
      bodies.push(res.body);
    }
    for (const body of bodies) expect(body).toEqual({ data: [], pagination: { page: 1, pageSize: 20, total: 0 } });
  });

  it("pagination lấy page và pageSize đã validate, total từ repository", async () => {
    nextPage = { items: [], total: 57 };
    const res = await get(AGENT_A, "?page=3&pageSize=25");
    expect(res.body.pagination).toEqual({ page: 3, pageSize: 25, total: 57 });
  });

  it("response 200 không có Location và không chứa trường của ticket", async () => {
    nextPage = { items: [claim("301")], total: 1 };
    const res = await get(AGENT_A);
    expect(res.headers.location).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toMatch(/subject|assignedAgentId|processingStatus|intakeStatus/);
  });
});

describe("GET /api/v1/me/claim-requests: query và phân trang", () => {
  it("mặc định: page 1, pageSize 20, không status, không ticketId", async () => {
    await get(AGENT_A);
    expect(claimCalls).toEqual([{ agentId: AGENT_A, query: { page: 1, pageSize: 20 } }]);
  });

  it.each(["PENDING", "APPROVED", "REJECTED", "CANCELLED"])("lọc status=%s được truyền xuống", async (status) => {
    await get(AGENT_A, `?status=${status}`);
    expect(claimCalls[0]?.query).toEqual({ page: 1, pageSize: 20, status });
  });

  it("lọc ticketId được truyền xuống dạng chuỗi, kết hợp với status và phân trang", async () => {
    await get(AGENT_A, "?ticketId=18446744073709551615&status=PENDING&page=2&pageSize=5");
    expect(claimCalls[0]?.query).toEqual({
      page: 2,
      pageSize: 5,
      status: "PENDING",
      ticketId: "18446744073709551615",
    });
  });

  it.each(["pending", "DONE", "", "PENDING,APPROVED"])("status=%j sai: 400", async (status) => {
    const res = await get(AGENT_A, `?status=${encodeURIComponent(status)}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_REQUEST");
    expect(claimCalls).toEqual([]);
  });

  it.each(["0", "-1", "abc", "1.5", "1e1", " 5", "", "18446744073709551616", "007"])("ticketId=%j sai: 400", async (id) => {
    const res = await get(AGENT_A, `?ticketId=${encodeURIComponent(id)}`);
    expect(res.status).toBe(400);
    expect(claimCalls).toEqual([]);
  });

  it("biên pageSize: 1 và 100 được, 0 và 101 bị 400", async () => {
    expect((await get(AGENT_A, "?pageSize=1")).status).toBe(200);
    expect((await get(AGENT_A, "?pageSize=100")).status).toBe(200);
    expect((await get(AGENT_A, "?pageSize=0")).status).toBe(400);
    expect((await get(AGENT_A, "?pageSize=101")).status).toBe(400);
    expect(claimCalls.map((call) => call.query.pageSize)).toEqual([1, 100]);
  });

  it.each(["0", "-1", "abc", "1.5", "", "1e1"])("page=%j sai: 400", async (page) => {
    const res = await get(AGENT_A, `?page=${encodeURIComponent(page)}`);
    expect(res.status).toBe(400);
    expect(claimCalls).toEqual([]);
  });

  it("biên offset 2.147.483.647: đúng giới hạn được, vượt 1 bị 400 (giống GET /tickets)", async () => {
    // pageSize 1: offset = page - 1.
    expect((await get(AGENT_A, "?pageSize=1&page=2147483648")).status).toBe(200);
    expect((await get(AGENT_A, "?pageSize=1&page=2147483649")).status).toBe(400);
    expect(claimCalls).toHaveLength(1);
    expect(claimCalls[0]?.query.page).toBe(2147483648);
  });

  it("tham số lặp: 400", async () => {
    for (const query of ["?status=PENDING&status=APPROVED", "?page=1&page=2", "?pageSize=5&pageSize=6", "?ticketId=1&ticketId=2"]) {
      expect((await get(AGENT_A, query)).status).toBe(400);
    }
    expect(claimCalls).toEqual([]);
  });

  it("thứ tự lỗi: query sai không làm lộ dữ liệu, repository không bị gọi", async () => {
    const res = await get(AGENT_A, "?status=SAI&pageSize=500");
    expect(res.status).toBe(400);
    expect(res.body.error.details).toBeDefined();
    expect(claimCalls).toEqual([]);
  });
});

describe("GET /api/v1/me/claim-requests: lỗi repository", () => {
  it("lỗi bất ngờ: 500 đã lọc, không lộ chi tiết", async () => {
    const failing: TicketRepository = {
      ...repository,
      async findClaimPage() {
        throw new Error("SELECT * FROM ticket_claim_requests: bí mật");
      },
    };
    const res = await request(
      createApp({ authConfig: config, authRepository, slaRepository: unusedSlaRepository, ticketRepository: failing, now: () => NOW }),
    )
      .get(URL)
      .set("Authorization", await bearer(AGENT_A));
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("bí mật");
    expect(JSON.stringify(res.body)).not.toContain("SELECT");
  });
});
