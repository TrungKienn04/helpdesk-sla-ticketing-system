import { HttpResponse, delay, http } from "msw";
import { describe, expect, it, vi } from "vitest";

import { ApiError, StaleSessionError } from "../api/errors";
import { request } from "../api/http";
import { createAppQueryClient } from "../app/providers";
import { errorBody } from "../mocks/handlers";
import { server } from "../mocks/server";
import { USERS, tokenFor } from "../mocks/fixtures";
import { deferred, signInAs } from "../test/utils";
import { session } from "./session";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("session store", () => {
  it("signIn lưu token vào sessionStorage và tăng epoch", () => {
    const before = session.getEpoch();
    signInAs("CUSTOMER");
    expect(sessionStorage.getItem("helpdesk_token_v1")).toBe(tokenFor("CUSTOMER"));
    expect(session.getSnapshot()).toMatchObject({ status: "authenticated", user: USERS.CUSTOMER });
    expect(session.getEpoch()).toBe(before + 1);
  });

  it("clear xóa token và dữ liệu theo tài khoản nhưng giữ tùy chọn theme", () => {
    signInAs("CUSTOMER");
    sessionStorage.setItem("helpdesk_draft_form", "x");
    localStorage.setItem("helpdesk_ui_filters", "y");
    localStorage.setItem("helpdesk_theme_v1", "light");
    session.clear("signed-out");
    expect(sessionStorage.getItem("helpdesk_token_v1")).toBeNull();
    expect(sessionStorage.getItem("helpdesk_draft_form")).toBeNull();
    expect(localStorage.getItem("helpdesk_ui_filters")).toBeNull();
    expect(localStorage.getItem("helpdesk_theme_v1")).toBe("light");
    expect(session.getSnapshot()).toMatchObject({ status: "anonymous", token: null, user: null, reason: "signed-out" });
  });

  it("rehydrate với token trong sessionStorage vào trạng thái booting, không có token thì anonymous", () => {
    sessionStorage.setItem("helpdesk_token_v1", "token-admin-1");
    session.rehydrate();
    expect(session.getSnapshot()).toMatchObject({ status: "booting", token: "token-admin-1", user: null });
    sessionStorage.clear();
    session.rehydrate();
    expect(session.getSnapshot().status).toBe("anonymous");
  });

  it("confirmUser bị bỏ qua khi epoch đã đổi", () => {
    sessionStorage.setItem("helpdesk_token_v1", "token-admin-1");
    session.rehydrate();
    const stale = session.getEpoch();
    session.rehydrate();
    expect(session.confirmUser(USERS.ADMIN, stale)).toBe(false);
    expect(session.confirmUser(USERS.ADMIN, session.getEpoch())).toBe(true);
  });

  it("onClear chạy khi phiên kết thúc", () => {
    const listener = vi.fn();
    const off = session.onClear(listener);
    session.clear("expired");
    off();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("epoch vẫn tăng khi token mới trùng giá trị với token cũ", () => {
    signInAs("ADMIN", 1);
    const first = session.getEpoch();
    session.clear("signed-out");
    signInAs("ADMIN", 1);
    expect(session.getEpoch()).toBeGreaterThan(first + 1);
    expect(session.getToken()).toBe(tokenFor("ADMIN", 1));
  });
});

// Response của phiên cũ về muộn không được làm mất hoặc đổi phiên mới. Dùng fetch giả bỏ qua tín hiệu hủy
// để kiểm đúng đường kiểm epoch khi response đã về tới lớp http.
describe("response muộn của phiên cũ (epoch)", () => {
  function lateFetch(status: number, body: unknown) {
    const gate = deferred();
    const sent = deferred();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      sent.resolve();
      await gate.promise;
      return json(body, status);
    });
    return { gate, sent };
  }

  it("1. 401 cũ về muộn sau khi đăng nhập phiên mới với token KHÁC: phiên mới giữ nguyên", async () => {
    const { gate, sent } = lateFetch(401, errorBody("INVALID_TOKEN", "x"));
    signInAs("ADMIN", 1);
    const pending = request("/x").catch((e: unknown) => e);
    await sent.promise;
    session.clear("signed-out");
    signInAs("ADMIN", 2);
    gate.resolve();
    expect(await pending).toBeInstanceOf(StaleSessionError);
    expect(session.getSnapshot()).toMatchObject({ status: "authenticated", token: tokenFor("ADMIN", 2), reason: null });
  });

  it("2. như trên nhưng token phiên mới GIỐNG HỆT token cũ: phiên mới giữ nguyên", async () => {
    const { gate, sent } = lateFetch(401, errorBody("INVALID_TOKEN", "x"));
    signInAs("ADMIN", 1);
    const pending = request("/x").catch((e: unknown) => e);
    await sent.promise;
    session.clear("signed-out");
    signInAs("ADMIN", 1);
    gate.resolve();
    expect(await pending).toBeInstanceOf(StaleSessionError);
    expect(session.getSnapshot()).toMatchObject({ status: "authenticated", token: tokenFor("ADMIN", 1), reason: null });
  });

  it("3. response 200 muộn của phiên cũ không ghi vào cache của phiên mới", async () => {
    const queryClient = createAppQueryClient();
    const { gate, sent } = lateFetch(200, { data: { secret: "của phiên cũ" } });
    signInAs("CUSTOMER", 1);
    const pending = queryClient.fetchQuery({ queryKey: ["things"], queryFn: () => request("/things"), retry: false }).catch((e: unknown) => e);
    await sent.promise;
    session.clear("signed-out");
    signInAs("CUSTOMER", 2);
    gate.resolve();
    // Cache bị xóa khi phiên kết thúc nên query bị hủy (hoặc bị bỏ vì phiên cũ). Dù theo đường nào, dữ liệu cũ không vào cache.
    const outcome = await pending;
    expect(outcome).toBeInstanceOf(Error);
    expect(queryClient.getQueryData(["things"])).toBeUndefined();
  });

  it("4. 401 cùng epoch kết thúc phiên với lý do expired", async () => {
    const { gate, sent } = lateFetch(401, errorBody("INVALID_TOKEN", "x"));
    signInAs("ADMIN", 1);
    const pending = request("/x").catch((e: unknown) => e);
    await sent.promise;
    gate.resolve();
    expect(await pending).toBeInstanceOf(ApiError);
    expect(session.getSnapshot()).toMatchObject({ status: "anonymous", reason: "expired" });
  });

  it("5. đổi tên thành công rồi đăng nhập lại: response cũ về muộn bị bỏ", async () => {
    const { gate, sent } = lateFetch(401, errorBody("INVALID_TOKEN", "x"));
    signInAs("CUSTOMER", 1);
    const pending = request("/x").catch((e: unknown) => e);
    await sent.promise;
    session.clear("name_changed");
    signInAs("CUSTOMER", 2);
    gate.resolve();
    expect(await pending).toBeInstanceOf(StaleSessionError);
    expect(session.getSnapshot()).toMatchObject({ status: "authenticated", token: tokenFor("CUSTOMER", 2) });
  });

  it("request đang bay bị hủy ngay khi phiên kết thúc và báo là phiên cũ", async () => {
    server.use(
      http.get("*/api/v1/slow", async () => {
        await delay(300);
        return HttpResponse.json({ data: {} });
      }),
    );
    signInAs("ADMIN");
    const pending = request("/slow").catch((e: unknown) => e);
    await delay(20);
    session.clear("signed-out");
    expect(await pending).toBeInstanceOf(StaleSessionError);
  });
});
