import { HttpResponse, delay, http } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "../mocks/server";
import { errorBody } from "../mocks/handlers";
import { signInAs } from "../test/utils";
import { session } from "../session/session";
import { ApiError, NetworkError, StaleSessionError } from "./errors";
import { request } from "./http";

describe("request", () => {
  it("gửi Bearer của phiên hiện tại và đọc envelope data", async () => {
    let authorization: string | null = null;
    server.use(
      http.get("*/api/v1/things", ({ request: req }) => {
        authorization = req.headers.get("Authorization");
        return HttpResponse.json({ data: { id: "18446744073709551615" }, pagination: { page: 1, pageSize: 20, total: 1 } });
      }),
    );
    signInAs("ADMIN");
    const result = await request<{ id: string }>("/things");
    expect(authorization).toBe("Bearer token-admin-1");
    expect(result.data.id).toBe("18446744073709551615"); // ID giữ nguyên dạng chuỗi
    expect(result.pagination?.total).toBe(1);
  });

  it("không gửi Bearer cho endpoint công khai", async () => {
    let authorization: string | null = "unset";
    server.use(
      http.get("*/api/v1/public", ({ request: req }) => {
        authorization = req.headers.get("Authorization");
        return HttpResponse.json({ data: {} });
      }),
    );
    signInAs("ADMIN");
    await request("/public", { auth: false });
    expect(authorization).toBeNull();
  });

  it("ánh xạ error.code, details, requestId và Retry-After", async () => {
    server.use(
      http.post("*/api/v1/x", () =>
        HttpResponse.json(errorBody("RATE_LIMITED", "Quá nhiều lần", [{ field: "a", message: "Giá trị không hợp lệ." }]), { status: 429, headers: { "Retry-After": "90" } }),
      ),
    );
    signInAs("ADMIN");
    const error = await request("/x", { method: "POST", body: {} }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect([apiError.status, apiError.code, apiError.requestId, apiError.retryAfterSeconds]).toEqual([429, "RATE_LIMITED", "req-test", 90]);
    expect(apiError.fieldMessage("a")).toBe("The value isn't valid.");
  });

  it("401 của request xác thực cùng epoch kết thúc phiên với lý do expired", async () => {
    server.use(http.get("*/api/v1/x", () => HttpResponse.json(errorBody("INVALID_TOKEN", "x"), { status: 401 })));
    signInAs("ADMIN");
    await expect(request("/x")).rejects.toBeInstanceOf(ApiError);
    expect(session.getSnapshot()).toMatchObject({ status: "anonymous", reason: "expired", token: null });
  });

  it("401 của endpoint dạng form (đăng nhập) không kết thúc phiên", async () => {
    server.use(http.post("*/api/v1/auth/login", () => HttpResponse.json(errorBody("INVALID_CREDENTIALS", "x"), { status: 401 })));
    signInAs("ADMIN");
    await expect(request("/auth/login", { method: "POST", body: {}, auth: false, on401: "form" })).rejects.toBeInstanceOf(ApiError);
    expect(session.getSnapshot().status).toBe("authenticated");
  });

  it("lỗi mạng trả NetworkError", async () => {
    server.use(http.get("*/api/v1/x", () => HttpResponse.error()));
    signInAs("ADMIN");
    await expect(request("/x")).rejects.toBeInstanceOf(NetworkError);
  });

  it("4xx không có envelope vẫn thành ApiError chung", async () => {
    server.use(http.get("*/api/v1/x", () => new HttpResponse("<html>", { status: 404 })));
    signInAs("ADMIN");
    const error = (await request("/x").catch((e: unknown) => e)) as ApiError;
    expect([error.status, error.code]).toEqual([404, "UNKNOWN_ERROR"]);
  });

  it("5xx không có envelope (proxy hoặc cổng khi backend không chạy) là NetworkError", async () => {
    server.use(http.get("*/api/v1/x", () => new HttpResponse("<html>", { status: 502 })));
    signInAs("ADMIN");
    await expect(request("/x")).rejects.toBeInstanceOf(NetworkError);
  });

  it("5xx có envelope lỗi vẫn là ApiError", async () => {
    server.use(http.get("*/api/v1/x", () => HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 })));
    signInAs("ADMIN");
    const error = (await request("/x").catch((e: unknown) => e)) as ApiError;
    expect([error.status, error.code]).toEqual([500, "INTERNAL_ERROR"]);
  });

  it("request bị bên gọi hủy thì ném AbortError, không phải StaleSessionError", async () => {
    server.use(http.get("*/api/v1/slow", async () => {
      await delay(200);
      return HttpResponse.json({ data: {} });
    }));
    signInAs("ADMIN");
    const controller = new AbortController();
    const pending = request("/slow", { signal: controller.signal });
    controller.abort();
    const error = await pending.catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(StaleSessionError);
    expect((error as Error).name).toBe("AbortError");
  });
});
