// Mức kiểm: API trong tiến trình bằng supertest trên createApp thật (xác thực, vai trò, validate params/query, service,
// controller, error handler). Repository ticket là bản giả ghi lại tham số nhận được; JWT là thật.
// Chưa chạm MySQL: việc lọc thật theo ticketId, thứ tự requestedAt/id giảm dần, total cùng snapshot, kiểm ticket tồn tại
// trong cùng giao dịch và trang vượt cuối cần kiểm trên MySQL (suite riêng, chưa được duyệt). Test này chỉ kiểm cách
// route/service/controller dùng repository và hình dạng response, không kiểm truy vấn Prisma.
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository } from "../../src/modules/auth/auth.repository.js";
import type { ClaimPage, ClaimRecord, TicketClaimListQuery, TicketRepository } from "../../src/modules/tickets/ticket.repository.js";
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
const ADMIN = "4";
const ACCOUNTS: Record<string, Role> = { [CUSTOMER]: "CUSTOMER", [AGENT_A]: "AGENT", [ADMIN]: "ADMIN" };
const MAX_ID = "18446744073709551615";
const OVER_MAX_ID = "18446744073709551616";
const TICKET = "104";
const url = (ticketId: string = TICKET) => `/api/v1/tickets/${ticketId}/claim-requests`;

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

let pageCalls: { ticketId: string; query: TicketClaimListQuery }[];
// Mọi lời gọi khác của repository (đọc ticket, claim của Agent, ghi) đều bị ghi lại và phải rỗng.
let otherCalls: string[];
// null mô phỏng ticket không tồn tại.
let nextPage: ClaimPage | null;

const repository: TicketRepository = {
  async inTransaction() {
    otherCalls.push("inTransaction");
    throw new Error("Đọc claim của ticket không được mở giao dịch ghi.");
  },
  async inAssignmentTransaction() {
    otherCalls.push("inAssignmentTransaction");
    throw new Error("Đọc claim của ticket không được mở giao dịch phân công.");
  },
  async inClaimTransaction() {
    otherCalls.push("inClaimTransaction");
    throw new Error("Đọc claim của ticket không được mở giao dịch claim.");
  },
  async findReadableFacts() {
    otherCalls.push("findReadableFacts");
    throw new Error("Đọc claim của ticket không được kiểm quyền đọc của Agent.");
  },
  async findDetail() {
    otherCalls.push("findDetail");
    return null;
  },
  async findPage() {
    otherCalls.push("findPage");
    throw new Error("Đọc claim của ticket không được liệt kê ticket.");
  },
  async findClaimPage() {
    otherCalls.push("findClaimPage");
    throw new Error("Đọc claim của ticket không được dùng danh sách claim của Agent.");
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
    throw new Error("Danh sách claim của ticket không được quyết định claim.");
  },
  async findTicketClaimPage(ticketId, query) {
    pageCalls.push({ ticketId, query });
    return nextPage;
  },
};

const appWith = (ticketRepository: TicketRepository) =>
  createApp({ authConfig: config, authRepository, slaRepository: unusedSlaRepository, ticketRepository, now: () => NOW });
const bearer = async (userId: string) => `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`;

async function get(userId: string | null, query = "", ticketId: string = TICKET) {
  const call = request(appWith(repository)).get(`${url(ticketId)}${query}`);
  return userId ? call.set("Authorization", await bearer(userId)) : call;
}

const claim = (id: string, overrides: Partial<ClaimRecord> = {}): ClaimRecord => ({
  id,
  ticketId: TICKET,
  agentId: AGENT_A,
  status: "PENDING",
  requestedAt: new Date("2026-12-05T10:00:00.123Z"),
  reviewedAt: null,
  decisionReason: null,
  ...overrides,
});

beforeEach(() => {
  pageCalls = [];
  otherCalls = [];
  nextPage = { items: [], total: 0 };
});

describe("GET /api/v1/tickets/{ticketId}/claim-requests: xác thực và vai trò", () => {
  it("thiếu token: 401, không gọi repository", async () => {
    const res = await get(null);
    expect(res.status).toBe(401);
    expect(pageCalls).toEqual([]);
    expect(otherCalls).toEqual([]);
  });

  it("token hợp lệ nhưng tài khoản không tồn tại: 401", async () => {
    const res = await get("999");
    expect(res.status).toBe(401);
    expect(pageCalls).toEqual([]);
  });

  it.each([
    ["Customer", CUSTOMER],
    ["Agent", AGENT_A],
  ])("%s nhận 403 FORBIDDEN và không gọi repository", async (_name, userId) => {
    const res = await get(userId);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
    expect(pageCalls).toEqual([]);
    expect(otherCalls).toEqual([]);
  });

  it.each([
    ["Customer", CUSTOMER],
    ["Agent", AGENT_A],
  ])("%s nhận 403 trước khi kiểm params và query, kể cả khi cả hai sai", async (_name, userId) => {
    const res = await get(userId, "?page=0&status=PENDING&pageSize=999", "abc");
    expect(res.status).toBe(403);
    expect(pageCalls).toEqual([]);
  });
});

describe("GET /api/v1/tickets/{ticketId}/claim-requests: params", () => {
  it.each([["abc"], ["0"], ["01"], ["-1"], ["1.5"], [OVER_MAX_ID]])("ticketId %j: 400 INVALID_REQUEST", async (id) => {
    const res = await get(ADMIN, "", id);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_REQUEST");
    expect(pageCalls).toEqual([]);
  });

  it("params sai được báo trước query sai", async () => {
    const res = await get(ADMIN, "?page=0", "abc");
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.error.details)).toContain("ticketId");
    expect(pageCalls).toEqual([]);
  });

  it("ID lớn nhất của BIGINT UNSIGNED được nhận và truyền xuống dạng chuỗi nguyên vẹn", async () => {
    const res = await get(ADMIN, "", MAX_ID);
    expect(res.status).toBe(200);
    expect(pageCalls).toEqual([{ ticketId: MAX_ID, query: { page: 1, pageSize: 20 } }]);
    expect(typeof pageCalls[0]?.ticketId).toBe("string");
  });
});

describe("GET /api/v1/tickets/{ticketId}/claim-requests: query và phân trang", () => {
  it("mặc định: page 1, pageSize 20; ticketId truyền xuống dạng chuỗi", async () => {
    const res = await get(ADMIN);
    expect(res.status).toBe(200);
    expect(pageCalls).toEqual([{ ticketId: TICKET, query: { page: 1, pageSize: 20 } }]);
    expect(typeof pageCalls[0]?.ticketId).toBe("string");
    expect(res.body.pagination).toEqual({ page: 1, pageSize: 20, total: 0 });
  });

  it("page và pageSize hợp lệ được truyền xuống và phản chiếu trong pagination", async () => {
    nextPage = { items: [claim("301")], total: 42 };
    const res = await get(ADMIN, "?page=3&pageSize=5");
    expect(res.status).toBe(200);
    expect(pageCalls).toEqual([{ ticketId: TICKET, query: { page: 3, pageSize: 5 } }]);
    expect(res.body.pagination).toEqual({ page: 3, pageSize: 5, total: 42 });
  });

  it("biên pageSize: 1 và 100 được, 0 và 101 bị 400", async () => {
    expect((await get(ADMIN, "?pageSize=1")).status).toBe(200);
    expect((await get(ADMIN, "?pageSize=100")).status).toBe(200);
    expect((await get(ADMIN, "?pageSize=0")).status).toBe(400);
    expect((await get(ADMIN, "?pageSize=101")).status).toBe(400);
    expect(pageCalls.map((call) => call.query.pageSize)).toEqual([1, 100]);
  });

  it.each(["0", "-1", "abc", "1.5", "", "1e1", " 5"])("page=%j sai: 400", async (page) => {
    const res = await get(ADMIN, `?page=${encodeURIComponent(page)}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_REQUEST");
    expect(pageCalls).toEqual([]);
  });

  it("biên offset 2.147.483.647: đúng giới hạn được, vượt 1 bị 400 (giống GET /tickets và /me)", async () => {
    // pageSize 1: offset = page - 1.
    expect((await get(ADMIN, "?pageSize=1&page=2147483648")).status).toBe(200);
    expect((await get(ADMIN, "?pageSize=1&page=2147483649")).status).toBe(400);
    expect(pageCalls).toHaveLength(1);
    expect(pageCalls[0]?.query.page).toBe(2147483648);
  });

  it("tham số lặp: 400", async () => {
    for (const query of ["?page=1&page=2", "?pageSize=5&pageSize=6"]) {
      expect((await get(ADMIN, query)).status).toBe(400);
    }
    expect(pageCalls).toEqual([]);
  });

  it.each([["status=PENDING"], ["ticketId=1"], ["agentId=3"], ["sort=requestedAt%3Aasc"], ["q=abc"], ["page=1&status=PENDING"]])(
    "tham số ngoài hợp đồng (%s): 400",
    async (query) => {
      const res = await get(ADMIN, `?${query}`);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("INVALID_REQUEST");
      expect(pageCalls).toEqual([]);
    },
  );
});

describe("GET /api/v1/tickets/{ticketId}/claim-requests: kết quả", () => {
  it("Admin nhận 200 với danh sách đúng thứ tự repository trả, không đổi thứ tự", async () => {
    nextPage = {
      items: [
        claim("303", { status: "REJECTED", reviewedAt: new Date("2026-12-06T07:00:00.000Z"), decisionReason: "Đã chọn Agent khác." }),
        claim("302", { status: "CANCELLED", reviewedAt: new Date("2026-12-06T06:00:00.000Z"), decisionReason: "Ticket đã được phân công trực tiếp." }),
        claim("301"),
      ],
      total: 3,
    };
    const res = await get(ADMIN);
    expect(res.status).toBe(200);
    expect(res.body.data.map((item: { id: string }) => item.id)).toEqual(["303", "302", "301"]);
    expect(res.body.pagination.total).toBe(3);
    expect(otherCalls).toEqual([]);
  });

  it("ticket không tồn tại: 404 NOT_FOUND", async () => {
    nextPage = null;
    const res = await get(ADMIN, "", "999999");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
    expect(res.body.data).toBeUndefined();
    expect(pageCalls).toEqual([{ ticketId: "999999", query: { page: 1, pageSize: 20 } }]);
  });

  it("ticket tồn tại nhưng chưa có claim: 200, data rỗng, total 0", async () => {
    nextPage = { items: [], total: 0 };
    const res = await get(ADMIN);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: [], pagination: { page: 1, pageSize: 20, total: 0 } });
  });

  it("trang vượt cuối: 200, data rỗng, giữ total của ticket", async () => {
    nextPage = { items: [], total: 7 };
    const res = await get(ADMIN, "?page=9&pageSize=20");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: [], pagination: { page: 9, pageSize: 20, total: 7 } });
  });

  it("trả đúng bảy trường Claim, ID là chuỗi, ngày ISO UTC, null giữ nguyên, claim mọi trạng thái", async () => {
    nextPage = {
      items: [
        claim("304", { status: "APPROVED", reviewedAt: new Date("2026-12-06T07:30:00.456Z") }),
        claim("303", { status: "REJECTED", reviewedAt: new Date("2026-12-06T07:00:00.000Z"), decisionReason: "Lý do." }),
        claim("302", { status: "CANCELLED", reviewedAt: new Date("2026-12-06T06:00:00.000Z"), decisionReason: "Hệ thống." }),
        claim("301"),
      ],
      total: 4,
    };
    const res = await get(ADMIN);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      {
        id: "304",
        ticketId: TICKET,
        agentId: AGENT_A,
        status: "APPROVED",
        requestedAt: "2026-12-05T10:00:00.123Z",
        reviewedAt: "2026-12-06T07:30:00.456Z",
        decisionReason: null,
      },
      {
        id: "303",
        ticketId: TICKET,
        agentId: AGENT_A,
        status: "REJECTED",
        requestedAt: "2026-12-05T10:00:00.123Z",
        reviewedAt: "2026-12-06T07:00:00.000Z",
        decisionReason: "Lý do.",
      },
      {
        id: "302",
        ticketId: TICKET,
        agentId: AGENT_A,
        status: "CANCELLED",
        requestedAt: "2026-12-05T10:00:00.123Z",
        reviewedAt: "2026-12-06T06:00:00.000Z",
        decisionReason: "Hệ thống.",
      },
      {
        id: "301",
        ticketId: TICKET,
        agentId: AGENT_A,
        status: "PENDING",
        requestedAt: "2026-12-05T10:00:00.123Z",
        reviewedAt: null,
        decisionReason: null,
      },
    ]);
    for (const item of res.body.data) expect(Object.keys(item).sort()).toEqual(
      ["agentId", "decisionReason", "id", "requestedAt", "reviewedAt", "status", "ticketId"],
    );
  });

  it("không rò trường nội bộ dù repository trả thừa trường", async () => {
    const leaky = { ...claim("301"), reviewedByUserId: "4", pendingMarker: 1, updatedAt: new Date(), subject: "bí mật" };
    nextPage = { items: [leaky as ClaimRecord], total: 1 };
    const res = await get(ADMIN);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data[0]).sort()).toEqual(
      ["agentId", "decisionReason", "id", "requestedAt", "reviewedAt", "status", "ticketId"],
    );
    expect(JSON.stringify(res.body)).not.toContain("bí mật");
    expect(JSON.stringify(res.body)).not.toContain("reviewedByUserId");
  });

  it("response 200 không có Location và chỉ gọi đúng một lần findTicketClaimPage", async () => {
    const res = await get(ADMIN);
    expect(res.headers.location).toBeUndefined();
    expect(pageCalls).toHaveLength(1);
    expect(otherCalls).toEqual([]);
  });
});

describe("GET /api/v1/tickets/{ticketId}/claim-requests: lỗi repository", () => {
  it("lỗi bất ngờ: 500 đã lọc, không lộ chi tiết", async () => {
    const failing: TicketRepository = {
      ...repository,
      async findTicketClaimPage() {
        throw new Error("SELECT * FROM ticket_claim_requests: bí mật");
      },
    };
    const res = await request(appWith(failing))
      .get(url())
      .set("Authorization", await bearer(ADMIN));
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(res.body)).not.toContain("bí mật");
    expect(JSON.stringify(res.body)).not.toContain("SELECT");
  });
});
