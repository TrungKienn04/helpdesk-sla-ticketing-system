// Mức kiểm: API trong tiến trình bằng supertest trên createApp thật (xác thực, vai trò, validate query, service,
// mapper, error handler). Repository ticket là bản giả trong bộ nhớ ghi lại phạm vi và truy vấn nhận được; JWT là thật.
// Chưa chạm MySQL: điều kiện lọc, sort, count cùng snapshot và wildcard của q được kiểm ở test/db/ticket-list-api.test.ts.
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository } from "../../src/modules/auth/auth.repository.js";
import type {
  TicketListQuery,
  TicketListScope,
  TicketPage,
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
const AGENT = "3";
const ADMIN = "4";
const ACCOUNTS: Record<string, Role> = { [CUSTOMER]: "CUSTOMER", [AGENT]: "AGENT", [ADMIN]: "ADMIN" };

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

let pageCalls: { scope: TicketListScope; query: TicketListQuery }[];
let otherCalls: string[];
let nextPage: TicketPage;

const repository: TicketRepository = {
  async inTransaction() {
    otherCalls.push("inTransaction");
    throw new Error("Danh sách không được mở giao dịch ghi.");
  },
  async inAssignmentTransaction() {
    otherCalls.push("inAssignmentTransaction");
    throw new Error("Danh sách không được mở giao dịch phân công.");
  },
  async inClaimTransaction() {
    otherCalls.push("inClaimTransaction");
    throw new Error("Danh sách không được mở giao dịch claim.");
  },
  async findReadableFacts() {
    otherCalls.push("findReadableFacts");
    throw new Error("Danh sách không được đọc phạm vi claim.");
  },
  async findDetail() {
    otherCalls.push("findDetail");
    return null;
  },
  async findClaimPage() {
    throw new Error("Danh sách ticket không được đọc danh sách claim.");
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
    throw new Error("Danh sách ticket không được quyết định claim.");
  },
  async findTicketClaimPage() {
    throw new Error("Danh sách ticket không được đọc claim của ticket.");
  },
  async findPage(scope, query) {
    pageCalls.push({ scope, query });
    return nextPage;
  },
};

const app = () =>
  createApp({ authConfig: config, authRepository, slaRepository: unusedSlaRepository, ticketRepository: repository, now: () => NOW });
const bearer = async (userId: string) => `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`;

async function list(userId: string | null, query = "") {
  const call = request(app()).get(`/api/v1/tickets${query}`);
  return userId ? call.set("Authorization", await bearer(userId)) : call;
}

const row = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  assignedAgentId: null,
  subject: `Ticket ${id}`,
  intakeStatus: "PENDING_REVIEW" as const,
  processingStatus: null,
  priority: null,
  createdAt: new Date("2026-12-05T10:00:00.000Z"),
  updatedAt: new Date("2026-12-05T11:30:00.000Z"),
  ...overrides,
});

beforeEach(() => {
  pageCalls = [];
  otherCalls = [];
  nextPage = { items: [], total: 0 };
});

describe("GET /api/v1/tickets (hàng đợi Admin)", () => {
  it("Admin nhận 200 với đúng 7 trường TicketSummary, ID là chuỗi và envelope phân trang", async () => {
    nextPage = {
      items: [
        row("18446744073709551615"),
        row("7", { intakeStatus: "ACCEPTED", processingStatus: "OPEN", priority: "HIGH" }),
      ],
      total: 42,
    };

    const response = await list(ADMIN);

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body.pagination).toEqual({ page: 1, pageSize: 20, total: 42 });
    expect(response.body.data).toEqual([
      {
        id: "18446744073709551615",
        subject: "Ticket 18446744073709551615",
        intakeStatus: "PENDING_REVIEW",
        processingStatus: null,
        priority: null,
        createdAt: "2026-12-05T10:00:00.000Z",
        updatedAt: "2026-12-05T11:30:00.000Z",
      },
      {
        id: "7",
        subject: "Ticket 7",
        intakeStatus: "ACCEPTED",
        processingStatus: "OPEN",
        priority: "HIGH",
        createdAt: "2026-12-05T10:00:00.000Z",
        updatedAt: "2026-12-05T11:30:00.000Z",
      },
    ]);
    for (const item of response.body.data) {
      expect(Object.keys(item).sort()).toEqual(
        ["createdAt", "id", "intakeStatus", "priority", "processingStatus", "subject", "updatedAt"],
      );
    }
  });

  it("trường nội bộ trong bản ghi của repository không lọt ra response", async () => {
    nextPage = {
      items: [row("9", { description: "mô tả", requesterId: "1", assignedAgentId: "3", project: { code: "X" } })],
      total: 1,
    };

    const response = await list(ADMIN);

    expect(JSON.stringify(response.body)).not.toMatch(/description|requesterId|assignedAgentId|project|mô tả/);
  });

  it("danh sách rỗng vẫn trả 200 với total 0", async () => {
    const response = await list(ADMIN, "?page=3&pageSize=5");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: [], pagination: { page: 3, pageSize: 5, total: 0 } });
  });

  it("không có query: phạm vi ALL và giá trị mặc định page 1, pageSize 20, createdAt:desc", async () => {
    await list(ADMIN);

    expect(pageCalls).toEqual([
      { scope: { kind: "ALL" }, query: { page: 1, pageSize: 20, sort: "createdAt:desc" } },
    ]);
  });

  it("chuyển đủ bộ lọc xuống repository, q được cắt khoảng trắng đầu cuối", async () => {
    const query =
      "?page=2&pageSize=50&q=%20b%C3%A1o%20c%C3%A1o%20&intakeStatus=ACCEPTED&processingStatus=OPEN&priority=HIGH&sort=updatedAt%3Aasc";

    const response = await list(ADMIN, query);

    expect(response.status).toBe(200);
    expect(pageCalls[0]?.query).toEqual({
      page: 2,
      pageSize: 50,
      sort: "updatedAt:asc",
      q: "báo cáo",
      intakeStatus: "ACCEPTED",
      processingStatus: "OPEN",
      priority: "HIGH",
    });
  });

  it("q chỉ có khoảng trắng coi như không lọc", async () => {
    await list(ADMIN, "?q=%20%20");

    expect(pageCalls[0]?.query).not.toHaveProperty("q");
  });

  it("q 200 ký tự (đếm theo code point) được nhận, 201 ký tự bị 400", async () => {
    expect((await list(ADMIN, `?q=${"đ".repeat(200)}`)).status).toBe(200);

    const response = await list(ADMIN, `?q=${"đ".repeat(201)}`);
    expect(response.status).toBe(400);
    expect(response.body.error.details).toEqual([{ field: "q", message: "Tối đa 200 ký tự." }]);
  });

  it.each(["createdAt:desc", "createdAt:asc", "updatedAt:desc", "updatedAt:asc"])("nhận sort %s", async (sort) => {
    const response = await list(ADMIN, `?sort=${encodeURIComponent(sort)}`);

    expect(response.status).toBe(200);
    expect(pageCalls[0]?.query.sort).toBe(sort);
  });

  it("pageSize 1 và 100 được nhận", async () => {
    expect((await list(ADMIN, "?pageSize=1")).status).toBe(200);
    expect((await list(ADMIN, "?pageSize=100")).status).toBe(200);
  });
});

describe("GET /api/v1/tickets: query sai trả 400 INVALID_REQUEST và không gọi repository", () => {
  it.each([
    ["page=0", "page"],
    ["page=-1", "page"],
    ["page=1.5", "page"],
    ["page=1e1", "page"],
    ["page=", "page"],
    ["page=%205", "page"],
    ["page=abc", "page"],
    ["pageSize=0", "pageSize"],
    ["pageSize=101", "pageSize"],
    ["pageSize=", "pageSize"],
    ["intakeStatus=DONE", "intakeStatus"],
    ["processingStatus=BAD", "processingStatus"],
    ["priority=CRITICAL", "priority"],
    ["sort=id%3Aasc", "sort"],
    ["sort=createdAt", "sort"],
    ["sort=createdAt%3Adesc%3Bdrop", "sort"],
    ["unknown=1", "unknown"],
  ])("%s", async (query, field) => {
    const response = await list(ADMIN, `?${query}`);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
    expect(response.body.error.requestId).toEqual(expect.any(String));
    expect(response.body.error.details.map((detail: { field: string }) => detail.field)).toContain(field);
    expect(pageCalls).toEqual([]);
  });

  it("tham số lặp (?q=a&q=b) bị từ chối", async () => {
    const response = await list(ADMIN, "?q=a&q=b");

    expect(response.status).toBe(400);
    expect(pageCalls).toEqual([]);
  });

  it("page vượt số nguyên an toàn bị 400 thay vì làm tròn", async () => {
    const response = await list(ADMIN, "?page=9007199254740993");

    expect(response.status).toBe(400);
    expect(response.body.error.details).toEqual([{ field: "page", message: "Phải là số nguyên từ 1." }]);
    expect(pageCalls).toEqual([]);
  });

  it("page cho offset vượt phạm vi kỹ thuật bị 400, page ngay dưới ngưỡng vẫn được nhận", async () => {
    // pageSize 100: offset = (page - 1) * 100. 21474837 → 2.147.483.600 ≤ 2^31 - 1, 21474838 → 2.147.483.700 > 2^31 - 1.
    expect((await list(ADMIN, "?pageSize=100&page=21474837")).status).toBe(200);

    const response = await list(ADMIN, "?pageSize=100&page=21474838");
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
    expect(response.body.error.details).toEqual([{ field: "page", message: "Số trang vượt phạm vi cho phép." }]);
    expect(pageCalls).toHaveLength(1);
  });

  it("chưa đặt trần nghiệp vụ: page 100001 với pageSize mặc định vẫn được nhận", async () => {
    const response = await list(ADMIN, "?page=100001");

    expect(response.status).toBe(200);
    expect(pageCalls[0]?.query.page).toBe(100001);
  });
});

describe("GET /api/v1/tickets: xác thực và vai trò", () => {
  it("không có token trả 401 kèm WWW-Authenticate", async () => {
    const response = await list(null);

    expect(response.status).toBe(401);
    expect(response.headers["www-authenticate"]).toBe("Bearer");
    expect(pageCalls).toEqual([]);
  });

  it("Customer được đọc danh sách với scope REQUESTER theo chính mình", async () => {
    const response = await list(CUSTOMER);

    expect(response.status).toBe(200);
    expect(pageCalls).toHaveLength(1);
    expect(pageCalls[0]?.scope).toEqual({ kind: "REQUESTER", requesterId: CUSTOMER });
    expect(otherCalls).toEqual([]);
  });

  it("Customer gửi relation hoặc query sai nhận 400, không gọi repository", async () => {
    const response = await list(CUSTOMER, "?page=0&sort=bad&unknown=1&relation=CANDIDATE");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
    expect(pageCalls).toEqual([]);
  });

  // Agent đọc theo phạm vi riêng (xem test/api/ticket-agent-read.test.ts). Ở đây chỉ giữ hợp đồng chung của route.
  it("Agent không còn nhận 403: query sai bị 400 như Admin, query hợp lệ được nhận", async () => {
    expect((await list(AGENT, "?pageSize=1000")).status).toBe(400);
    expect((await list(AGENT)).status).toBe(200);
  });

  it("Admin gửi relation nhận 400 INVALID_REQUEST như mọi tham số ngoài hợp đồng, không gọi repository", async () => {
    const response = await list(ADMIN, "?relation=CANDIDATE");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
    expect(response.body.error.details).toEqual([{ field: "relation", message: "Trường không được chấp nhận." }]);
    expect(pageCalls).toEqual([]);
  });

  it("token của tài khoản không tồn tại trả 401", async () => {
    const response = await list("999");

    expect(response.status).toBe(401);
    expect(pageCalls).toEqual([]);
  });
});
