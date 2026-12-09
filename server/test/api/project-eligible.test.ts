// Mức kiểm: GET /api/v1/projects/eligible-for-ticket qua createApp thật (xác thực, vai trò, validate query, router),
// JWT thật, repository dự án là bản giả lọc theo customerId như truy vấn thật. Chưa chạm MySQL.
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository } from "../../src/modules/auth/auth.repository.js";
import type { ProjectRepository } from "../../src/modules/projects/project.repository.js";
import type { ProjectForCustomer } from "../../src/modules/tickets/ticket.repository.js";
import { isProjectEligible } from "../../src/modules/tickets/ticket.service.js";
import type { Role } from "../../src/shared/auth/authenticate.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { unusedSlaRepository, unusedTicketRepository } from "../support/app-deps.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
});
const NOW = new Date("2026-12-06T08:00:00.000Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const CUSTOMER_A = "1";
const CUSTOMER_B = "2";
const CUSTOMER_EMPTY = "6";
const AGENT = "3";
const ADMIN = "4";
const ACCOUNTS: Record<string, Role> = {
  [CUSTOMER_A]: "CUSTOMER",
  [CUSTOMER_B]: "CUSTOMER",
  [CUSTOMER_EMPTY]: "CUSTOMER",
  [AGENT]: "AGENT",
  [ADMIN]: "ADMIN",
};
const URL = "/api/v1/projects/eligible-for-ticket";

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

type Row = ProjectForCustomer & { customerId: string };
const project = (
  id: string,
  code: string,
  customerId: string,
  overrides: Partial<ProjectForCustomer> = {},
): Row => ({
  id,
  code,
  name: `Dự án ${code}`,
  customerId,
  handedOverAt: ago(30),
  supportPolicyStatus: "ACTIVE",
  warrantyDurationDays: null,
  ...overrides,
});

// Dự án của A: hai dự án đủ điều kiện (xếp sai thứ tự mã để kiểm sắp xếp ở repository giả) và bốn dự án không đủ.
const ROWS: Row[] = [
  project("11", "PRJ-A-OK-2", CUSTOMER_A),
  project("10", "PRJ-A-OK-1", CUSTOMER_A, { warrantyDurationDays: 90 }),
  project("12", "PRJ-A-NOT-HANDED-OVER", CUSTOMER_A, { handedOverAt: null }),
  project("13", "PRJ-A-FUTURE", CUSTOMER_A, { handedOverAt: new Date(NOW.getTime() + DAY) }),
  project("14", "PRJ-A-INACTIVE-POLICY", CUSTOMER_A, { supportPolicyStatus: "INACTIVE" }),
  project("15", "PRJ-A-EXPIRED", CUSTOMER_A, { handedOverAt: ago(200), warrantyDurationDays: 90 }),
  project("20", "PRJ-B-OK", CUSTOMER_B),
];

let calls: string[];
const projectRepository: ProjectRepository = {
  async findByCustomer(customerId) {
    calls.push(customerId);
    return ROWS.filter((row) => row.customerId === customerId)
      .sort((a, b) => a.code.localeCompare(b.code))
      .map(({ customerId: _owner, ...rest }) => rest);
  },
};

const app = () =>
  createApp({
    authConfig: config,
    authRepository,
    slaRepository: unusedSlaRepository,
    ticketRepository: unusedTicketRepository,
    projectRepository,
    now: () => NOW,
  });
const bearer = async (userId: string) =>
  `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`;
const get = async (userId: string, query = "") => request(app()).get(`${URL}${query}`).set("Authorization", await bearer(userId));

beforeEach(() => {
  calls = [];
});

describe("GET /projects/eligible-for-ticket", () => {
  it("Customer có dự án: chỉ trả id, code, name của dự án đủ điều kiện, theo mã", async () => {
    const res = await get(CUSTOMER_A);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      data: [
        { id: "10", code: "PRJ-A-OK-1", name: "Dự án PRJ-A-OK-1" },
        { id: "11", code: "PRJ-A-OK-2", name: "Dự án PRJ-A-OK-2" },
      ],
      pagination: { page: 1, pageSize: 100, total: 2 },
    });
  });

  it("dùng đúng quy tắc của POST /tickets: danh sách bằng đúng tập isProjectEligible", async () => {
    const res = await get(CUSTOMER_A);
    const expected = ROWS.filter((row) => row.customerId === CUSTOMER_A && isProjectEligible(row, NOW)).map((row) => row.code);
    expect(res.body.data.map((item: { code: string }) => item.code).sort()).toEqual(expected.sort());
    // Mỗi loại không đủ điều kiện đều vắng mặt.
    const codes = JSON.stringify(res.body);
    for (const code of ["NOT-HANDED-OVER", "FUTURE", "INACTIVE-POLICY", "EXPIRED"]) expect(codes).not.toContain(code);
  });

  it("đúng hạn bảo hành vẫn đủ điều kiện, quá một mili giây thì không", async () => {
    const edge = ROWS.find((row) => row.code === "PRJ-A-OK-1")!;
    expect(isProjectEligible({ ...edge, handedOverAt: new Date(NOW.getTime() - 90 * DAY) }, NOW)).toBe(true);
    expect(isProjectEligible({ ...edge, handedOverAt: new Date(NOW.getTime() - 90 * DAY - 1) }, NOW)).toBe(false);
  });

  it("Customer không có dự án nào: 200 với danh sách rỗng", async () => {
    const res = await get(CUSTOMER_EMPTY);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: [], pagination: { page: 1, pageSize: 100, total: 0 } });
  });

  it("không lộ dự án của Customer khác; phạm vi lấy từ token", async () => {
    const asA = await get(CUSTOMER_A);
    expect(JSON.stringify(asA.body)).not.toContain("PRJ-B-OK");
    expect(calls).toEqual([CUSTOMER_A]);
    const asB = await get(CUSTOMER_B);
    expect(asB.body.data).toEqual([{ id: "20", code: "PRJ-B-OK", name: "Dự án PRJ-B-OK" }]);
    expect(JSON.stringify(asB.body)).not.toContain("PRJ-A");
  });

  it.each([["customerId=2"], ["customerId=1"], ["page=1"], ["q=PRJ"]])("từ chối tham số query %s và không truy vấn", async (query) => {
    const res = await get(CUSTOMER_A, `?${query}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_REQUEST");
    expect(calls).toEqual([]);
  });

  it.each([
    ["Agent", AGENT],
    ["Admin", ADMIN],
  ])("%s nhận 403 và không truy vấn", async (_name, userId) => {
    const res = await get(userId);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
    expect(calls).toEqual([]);
  });

  it("thiếu token: 401; chỉ nhận GET", async () => {
    expect((await request(app()).get(URL)).status).toBe(401);
    const post = await request(app()).post(URL).set("Authorization", await bearer(CUSTOMER_A)).send({});
    expect(post.status).toBeGreaterThanOrEqual(404);
    expect(calls).toEqual([]);
  });
});
