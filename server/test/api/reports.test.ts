// Mức kiểm: API trong tiến trình cho docs/05 #39, #40. Repository giả ghi lại phạm vi nhận được.
// Phép đếm theo trạng thái và theo phạm vi Agent trên dữ liệu thật kiểm ở test/db/admin-api.test.ts.
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository } from "../../src/modules/auth/auth.repository.js";
import type { ReportRepository, ReportScope } from "../../src/modules/reports/report.repository.js";
import type { Role } from "../../src/shared/auth/authenticate.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { unusedSlaRepository, unusedTicketRepository } from "../support/app-deps.js";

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

const ticketReport = {
  total: 3,
  byIntakeStatus: { PENDING_REVIEW: 1, ACCEPTED: 2, REJECTED: 0 },
  byProcessingStatus: { OPEN: 1, IN_PROGRESS: 1, WAITING_FOR_CUSTOMER: 0, RESOLVED: 0, CLOSED: 0 },
};
const slaReport = {
  byType: {
    FIRST_RESPONSE: { met: 2, breachedCompleted: 0, breachedIncomplete: 1 },
    RESOLUTION: { met: 0, breachedCompleted: 0, breachedIncomplete: 0 },
  },
};

let calls: { method: string; scope: ReportScope }[];
const repository: ReportRepository = {
  async ticketReport(scope) {
    calls.push({ method: "ticketReport", scope });
    return ticketReport;
  },
  async slaReport(scope) {
    calls.push({ method: "slaReport", scope });
    return slaReport;
  },
};

const app = () =>
  createApp({
    authConfig: config,
    authRepository,
    slaRepository: unusedSlaRepository,
    ticketRepository: unusedTicketRepository,
    reportRepository: repository,
    now: () => NOW,
  });
const get = async (userId: string | null, path: string) => {
  const call = request(app()).get(`/api/v1/reports${path}`);
  if (userId) call.set("Authorization", `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`);
  return call;
};

beforeEach(() => {
  calls = [];
});

describe.each([
  ["/tickets", "ticketReport", ticketReport],
  ["/sla", "slaReport", slaReport],
] as const)("GET /reports%s", (path, method, body) => {
  it("không token 401; Customer 403; không gọi repository", async () => {
    expect((await get(null, path)).status).toBe(401);
    const customer = await get(CUSTOMER, path);
    expect(customer.status).toBe(403);
    expect(customer.body.error.code).toBe("FORBIDDEN");
    expect(calls).toEqual([]);
  });

  it("Admin xem toàn workspace, Agent chỉ phạm vi của chính mình lấy từ token", async () => {
    const admin = await get(ADMIN, path);
    expect(admin.status).toBe(200);
    expect(admin.body).toEqual({ data: body });
    expect(calls.at(-1)).toEqual({ method, scope: { kind: "ALL" } });

    const agent = await get(AGENT, path);
    expect(agent.status).toBe(200);
    expect(calls.at(-1)).toEqual({ method, scope: { kind: "AGENT", agentId: AGENT } });
  });

  it("không nhận tham số: agentId hay bất kỳ query nào cũng 400, không mở rộng phạm vi", async () => {
    for (const query of ["?agentId=9", "?scope=ALL", "?page=1"]) {
      const response = await get(AGENT, `${path}${query}`);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe("INVALID_REQUEST");
    }
    expect(calls).toEqual([]);
  });
});
