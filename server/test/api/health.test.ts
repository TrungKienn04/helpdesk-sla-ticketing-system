import request from "supertest";
import { describe, expect, it } from "vitest";

import { type AppDeps, createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import { unusedDeps } from "../support/app-deps.js";

// App không có tài khoản nào: các test này không đụng tới đăng nhập.
const testDeps: AppDeps = {
  authConfig: readAuthConfig({
    JWT_SECRET: "khoa-ky-danh-cho-test-".padEnd(40, "k"),
    JWT_ISSUER: "helpdesk-api",
    JWT_AUDIENCE: "helpdesk-client",
  }),
  authRepository: {
    findLoginRecordByEmail: async () => null,
    findProfileById: async () => null,
    findAccount: async () => null,
    findCredentialsById: async () => null,
    updateFullName: async () => false,
    changePassword: async () => false,
  },
  ...unusedDeps,
};

describe("GET /api/v1/health", () => {
  it("trả 200 với body cố định", async () => {
    const response = await request(createApp(testDeps)).get("/api/v1/health");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toMatch(/application\/json/);
    expect(response.body).toEqual({ data: { status: "ok" } });
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });
});
