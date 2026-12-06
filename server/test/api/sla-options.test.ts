// Mức kiểm: API trong tiến trình bằng supertest trên createApp thật (route, xác thực, vai trò, validation, error handler).
// Repository SLA là bản giả trong bộ nhớ có đếm số lần gọi; JWT là thật.
// Chưa chạm MySQL thật: ca qua database nằm ở test/db/tickets-api.test.ts và cần duyệt riêng.
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import type { AuthRepository } from "../../src/modules/auth/auth.repository.js";
import type { Priority } from "../../src/modules/sla/sla-options.js";
import type { ActiveSlaPolicy, SlaRepository } from "../../src/modules/sla/sla.repository.js";
import { type Role } from "../../src/shared/auth/authenticate.js";
import { signAccessToken } from "../../src/shared/auth/token.js";
import { unusedTicketRepository } from "../support/app-deps.js";

const config = readAuthConfig({
  JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
  JWT_ISSUER: "helpdesk-api",
  JWT_AUDIENCE: "helpdesk-client",
});
const NOW = new Date("2026-12-06T08:00:00.000Z");
const ACCOUNTS: Record<string, Role> = { "1": "CUSTOMER", "3": "AGENT", "4": "ADMIN" };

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

const HIGH: ActiveSlaPolicy = {
  id: "11",
  priority: "HIGH",
  firstResponseTargetMinutes: 60,
  resolutionTargetMinutes: 480,
};

let lookups: Priority[];
let policies: Partial<Record<Priority, ActiveSlaPolicy>>;

const slaRepository: SlaRepository = {
  findActivePolicy: async (priority) => {
    lookups.push(priority);
    return policies[priority] ?? null;
  },
};

const app = () =>
  createApp({ authConfig: config, authRepository, slaRepository, ticketRepository: unusedTicketRepository, now: () => NOW });
const bearer = async (userId: string) => `Bearer ${await signAccessToken({ userId, authVersion: 0 }, config, NOW)}`;
const get = async (path: string, userId: string | null) => {
  const call = request(app()).get(path);
  return userId ? call.set("Authorization", await bearer(userId)) : call;
};

beforeEach(() => {
  lookups = [];
  policies = { HIGH };
});

describe("GET /api/v1/sla-options", () => {
  it.each([
    ["Customer", "1"],
    ["Admin", "4"],
  ])("%s nhận 200 với 41 lựa chọn mỗi mốc và mốc mặc định", async (_name, userId) => {
    const response = await get("/api/v1/sla-options?priority=HIGH", userId);

    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    const { priority, defaults, options } = response.body.data as {
      priority: string;
      defaults: unknown;
      options: Record<"firstResponseMinutes" | "resolutionMinutes", { adjustmentPercent: number; targetMinutes: number }[]>;
    };
    expect(priority).toBe("HIGH");
    expect(defaults).toEqual({ firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 });
    expect(Object.keys(options).sort()).toEqual(["firstResponseMinutes", "resolutionMinutes"]);

    for (const list of [options.firstResponseMinutes, options.resolutionMinutes]) {
      // Đủ 41 mục, thứ tự −20..+20 bước 1, mỗi mục chỉ có hai trường theo hợp đồng.
      expect(list).toHaveLength(41);
      expect(list.map((option) => option.adjustmentPercent)).toEqual(Array.from({ length: 41 }, (_, i) => i - 20));
      for (const option of list) expect(Object.keys(option).sort()).toEqual(["adjustmentPercent", "targetMinutes"]);
    }
    expect(options.firstResponseMinutes[0]).toEqual({ adjustmentPercent: -20, targetMinutes: 48 });
    expect(options.firstResponseMinutes[20]).toEqual({ adjustmentPercent: 0, targetMinutes: 60 });
    expect(options.firstResponseMinutes[40]).toEqual({ adjustmentPercent: 20, targetMinutes: 72 });
    expect(options.resolutionMinutes[0]).toEqual({ adjustmentPercent: -20, targetMinutes: 384 });
    expect(options.resolutionMinutes[20]).toEqual({ adjustmentPercent: 0, targetMinutes: 480 });
    expect(options.resolutionMinutes[40]).toEqual({ adjustmentPercent: 20, targetMinutes: 576 });
    // Làm tròn nửa lên: 60 phút +13% là 68. Các mục trùng targetMinutes được giữ, không gộp.
    expect(options.firstResponseMinutes.find((option) => option.adjustmentPercent === 13)?.targetMinutes).toBe(68);
    const duplicates = options.firstResponseMinutes.filter((option) => option.targetMinutes === 49);
    expect(duplicates.map((option) => option.adjustmentPercent)).toEqual([-19, -18]);
    expect(lookups).toEqual(["HIGH"]);
  });

  it("trả đúng tập của policy đang ACTIVE: policy 90 phút cho tập khác policy 60 phút", async () => {
    policies.HIGH = { ...HIGH, firstResponseTargetMinutes: 90 };

    const response = await get("/api/v1/sla-options?priority=HIGH", "1");

    expect(response.status).toBe(200);
    expect(response.body.data.defaults.firstResponseTargetMinutes).toBe(90);
    const minutes = response.body.data.options.firstResponseMinutes.map((option: { targetMinutes: number }) => option.targetMinutes);
    expect(minutes[0]).toBe(72);
    expect(minutes[20]).toBe(90);
    expect(minutes).not.toContain(55);
  });

  it("Priority chưa có policy ACTIVE trả 404 NOT_FOUND", async () => {
    const response = await get("/api/v1/sla-options?priority=LOW", "1");

    expect(response.status).toBe(404);
    expect(response.body.error).toMatchObject({ code: "NOT_FOUND", requestId: expect.any(String) });
  });

  it("Agent bị 403 và không có lần tra nào", async () => {
    const response = await get("/api/v1/sla-options?priority=HIGH", "3");

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("FORBIDDEN");
    expect(lookups).toEqual([]);
  });

  it("không có token trả 401 kèm WWW-Authenticate", async () => {
    const response = await get("/api/v1/sla-options?priority=HIGH", null);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("AUTH_REQUIRED");
    expect(response.headers["www-authenticate"]).toBe("Bearer");
    expect(lookups).toEqual([]);
  });

  it("vai trò được kiểm trước validation: Agent gửi query sai vẫn nhận 403", async () => {
    const response = await get("/api/v1/sla-options?priority=NONE", "3");

    expect(response.status).toBe(403);
  });

  it.each([
    ["thiếu priority", "/api/v1/sla-options"],
    ["priority sai giá trị", "/api/v1/sla-options?priority=NONE"],
    ["priority viết thường", "/api/v1/sla-options?priority=high"],
    ["priority lặp", "/api/v1/sla-options?priority=HIGH&priority=LOW"],
    ["tham số ngoài hợp đồng", "/api/v1/sla-options?priority=HIGH&extra=1"],
  ])("%s trả 400 INVALID_REQUEST và không tra repository", async (_name, path) => {
    const response = await get(path, "1");

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_REQUEST");
    expect(lookups).toEqual([]);
  });
});
