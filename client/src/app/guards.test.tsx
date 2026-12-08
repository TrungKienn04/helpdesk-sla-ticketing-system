import { act, screen, waitFor } from "@testing-library/react";
import { HttpResponse, delay, http } from "msw";
import { describe, expect, it } from "vitest";

import { errorBody } from "../mocks/handlers";
import { server } from "../mocks/server";
import { session } from "../session/session";
import { currentPath, renderApp, signInAs } from "../test/utils";

describe("route bảo vệ", () => {
  it("chưa đăng nhập thì về /login", async () => {
    const { router } = renderApp("/customer/requests");
    await waitFor(() => expect(currentPath(router)).toBe("/login"));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });

  it("đã đăng nhập: / chuyển về trang chủ của vai trò", async () => {
    signInAs("AGENT");
    const { router } = renderApp("/");
    await waitFor(() => expect(currentPath(router)).toBe("/agent/queue"));
    expect(await screen.findByRole("heading", { name: "Work queue" })).toBeInTheDocument();
  });

  it("sai vai trò thì về trang chủ của vai trò đang đăng nhập", async () => {
    signInAs("CUSTOMER");
    const { router } = renderApp("/admin/users");
    await waitFor(() => expect(currentPath(router)).toBe("/customer/requests"));
  });

  it("mọi mục điều hướng Admin đều là màn thật, không còn màn giữ chỗ", async () => {
    signInAs("ADMIN");
    renderApp("/admin/users");
    expect(await screen.findByRole("heading", { name: "Users" })).toBeInTheDocument();
    expect(screen.queryByText(/not implemented yet/i)).not.toBeInTheDocument();
  });

  it("đường dẫn không tồn tại trong vùng của vai trò hiện trang không tìm thấy", async () => {
    signInAs("ADMIN");
    renderApp("/admin/khong-co");
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
  });
});

describe("tải lại trang với token trong sessionStorage", () => {
  it("chỉ hiện nội dung bảo vệ sau khi GET /auth/me xác nhận", async () => {
    server.use(
      http.get("*/api/v1/auth/me", async () => {
        await delay(60);
        return HttpResponse.json({ data: { id: "13", fullName: "Quản trị viên demo", email: "admin@example.test", role: "ADMIN" } });
      }),
    );
    sessionStorage.setItem("helpdesk_token_v1", "token-admin-1");
    act(() => session.rehydrate());
    renderApp("/admin/users");
    expect(screen.getByText("Checking your session…")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Users" })).not.toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Users" })).toBeInTheDocument();
  });

  it("/auth/me trả 401 thì xóa phiên và về /login?expired=1 kèm banner", async () => {
    sessionStorage.setItem("helpdesk_token_v1", "token-het-han");
    act(() => session.rehydrate());
    const { router } = renderApp("/customer/requests");
    await waitFor(() => expect(currentPath(router)).toBe("/login?expired=1"));
    expect(await screen.findByText("Your session expired. Sign in again to continue.")).toBeInTheDocument();
    expect(sessionStorage.getItem("helpdesk_token_v1")).toBeNull();
  });

  it("backend không khả dụng: hiện trạng thái lỗi có Try again và thử lại được", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.error()));
    sessionStorage.setItem("helpdesk_token_v1", "token-admin-1");
    act(() => session.rehydrate());
    renderApp("/admin/users");
    expect(await screen.findByText("Can't reach the server")).toBeInTheDocument();
    server.resetHandlers();
    act(() => screen.getByRole("button", { name: "Try again" }).click());
    expect(await screen.findByRole("heading", { name: "Users" })).toBeInTheDocument();
  });

  it("lỗi 500 từ /auth/me không xóa phiên", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 })));
    sessionStorage.setItem("helpdesk_token_v1", "token-admin-1");
    act(() => session.rehydrate());
    renderApp("/admin/users");
    expect(await screen.findByText("Can't reach the server")).toBeInTheDocument();
    expect(sessionStorage.getItem("helpdesk_token_v1")).toBe("token-admin-1");
  });
});
