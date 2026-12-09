import express, { type RequestHandler } from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type AppDeps, createApp } from "../../src/app.js";
import { readAuthConfig } from "../../src/config/auth-env.js";
import { errorHandler } from "../../src/shared/error-handler.js";
import { AppError } from "../../src/shared/errors.js";
import { assignRequestId } from "../../src/shared/request-id.js";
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const LIMIT_BYTES = 32 * 1024;

function errorBody(code: string) {
  return {
    error: { code, message: expect.any(String), requestId: expect.stringMatching(UUID) },
  };
}

// App riêng cho test để kiểm error handler mà không thêm route giả vào ứng dụng.
function appThatThrows(handler: RequestHandler) {
  const app = express();
  app.use(assignRequestId);
  app.get("/boom", handler);
  app.use(errorHandler);
  return app;
}

function postJson(body: string, contentType = "application/json") {
  return request(createApp(testDeps)).post("/api/v1/khong-ton-tai").set("Content-Type", contentType).send(body);
}

// Chuỗi JSON hợp lệ có đúng số byte yêu cầu.
function jsonOfSize(bytes: number) {
  return JSON.stringify({ a: "x".repeat(bytes - '{"a":""}'.length) });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("route không tồn tại", () => {
  it.each([
    ["get", "/api/v1/khong-ton-tai"],
    ["get", "/khong-ton-tai"],
    ["post", "/api/v1/health"],
  ] as const)("%s %s trả 404 JSON", async (method, path) => {
    const response = await request(createApp(testDeps))[method](path);

    expect(response.status).toBe(404);
    expect(response.headers["content-type"]).toMatch(/application\/json/);
    expect(response.body).toEqual(errorBody("NOT_FOUND"));
  });

  it("server tự sinh requestId khác nhau và bỏ qua giá trị của client", async () => {
    const app = createApp(testDeps);
    const send = () => request(app).get("/khong-ton-tai").set("X-Request-Id", "gia-tri-client");

    const first = await send();
    const second = await send();

    expect(first.body.error.requestId).toMatch(UUID);
    expect(second.body.error.requestId).toMatch(UUID);
    expect(first.body.error.requestId).not.toBe(second.body.error.requestId);
  });
});

describe("lỗi từ parser JSON", () => {
  it("JSON sai cú pháp trả 400 và không lặp lại nội dung đã gửi", async () => {
    const response = await postJson('{"marker":"khong-lap-lai",');

    expect(response.status).toBe(400);
    expect(response.body).toEqual(errorBody("INVALID_REQUEST"));
    expect(response.text).not.toContain("khong-lap-lai");
  });

  it("body đúng giới hạn 32 KiB vẫn được nhận", async () => {
    const response = await postJson(jsonOfSize(LIMIT_BYTES));

    expect(response.status).toBe(404);
  });

  it("body vượt 32 KiB trả 413", async () => {
    const response = await postJson(jsonOfSize(LIMIT_BYTES + 1));

    expect(response.status).toBe(413);
    expect(response.body).toEqual(errorBody("PAYLOAD_TOO_LARGE"));
  });

  it("charset không hỗ trợ trả 400", async () => {
    const response = await postJson("{}", "application/json; charset=latin1");

    expect(response.status).toBe(400);
    expect(response.body).toEqual(errorBody("INVALID_REQUEST"));
  });

  it("content encoding không hỗ trợ trả 400", async () => {
    const response = await postJson("{}").set("Content-Encoding", "compress");

    expect(response.status).toBe(400);
    expect(response.body).toEqual(errorBody("INVALID_REQUEST"));
  });
});

describe("error handler", () => {
  it("giữ status, mã và details của AppError", async () => {
    const details = [{ field: "subject", message: "Bắt buộc." }];
    const app = appThatThrows(() => {
      throw new AppError(422, "VALIDATION_ERROR", "Dữ liệu không hợp lệ.", details);
    });

    const response = await request(app).get("/boom");

    expect(response.status).toBe(422);
    expect(response.body.error).toMatchObject({ code: "VALIDATION_ERROR", details });
  });

  it("lỗi bất ngờ trả 500, không lộ stack hay thông điệp gốc", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = appThatThrows(() => {
      throw new Error("chi-tiet-bi-mat");
    });

    const response = await request(app).get("/boom");

    expect(response.status).toBe(500);
    expect(response.body).toEqual(errorBody("INTERNAL_ERROR"));
    expect(response.text).not.toContain("chi-tiet-bi-mat");
    expect(response.text).not.toContain("    at ");
    const logged = log.mock.calls.flat().join("\n");
    expect(logged).toContain(response.body.error.requestId);
    expect(logged).not.toContain("chi-tiet-bi-mat");
  });

  it("lỗi có status nhưng type không nằm trong danh sách vẫn là 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const app = appThatThrows(() => {
      throw Object.assign(new Error("khac"), { status: 415, type: "loai.khac" });
    });

    const response = await request(app).get("/boom");

    expect(response.status).toBe(500);
    expect(response.body).toEqual(errorBody("INTERNAL_ERROR"));
  });
});
