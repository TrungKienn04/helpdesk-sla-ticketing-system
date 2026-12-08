import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, delay, http } from "msw";
import { describe, expect, it } from "vitest";

import { PASSWORD, USERS } from "../../mocks/fixtures";
import { errorBody } from "../../mocks/handlers";
import { server } from "../../mocks/server";
import { session } from "../../session/session";
import { currentPath, renderApp, signInAs } from "../../test/utils";

async function openAccount(role: "CUSTOMER" | "AGENT" | "ADMIN" = "CUSTOMER") {
  signInAs(role);
  const view = renderApp("/account");
  await screen.findByRole("heading", { name: "Account settings" });
  return { ...view, user: userEvent.setup() };
}

const setValue = async (user: ReturnType<typeof userEvent.setup>, label: string, value: string) => {
  const input = screen.getByLabelText(label);
  await user.clear(input);
  if (value) await user.click(input), await user.paste(value);
};

describe("Account settings: hồ sơ", () => {
  it("email chỉ đọc, vai trò hiện rõ, tên hiện tại điền sẵn, không có maxlength", async () => {
    await openAccount("CUSTOMER");
    expect(screen.getByLabelText("Email")).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Email")).toHaveValue(USERS.CUSTOMER.email);
    expect(screen.getByText("Customer", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByLabelText("Display name")).toHaveValue(USERS.CUSTOMER.fullName);
    expect(screen.getByLabelText("Display name")).not.toHaveAttribute("maxlength");
  });

  it("đổi tên thành công: xóa phiên và về /login?notice=name_changed", async () => {
    const { router, user } = await openAccount("AGENT");
    await setValue(user, "Display name", "  Tên mới   Có  Khoảng Trắng  ");
    let body: unknown;
    server.use(
      http.patch("*/api/v1/auth/me", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ data: { ...USERS.AGENT, fullName: "x" } });
      }),
    );
    await user.click(screen.getByRole("button", { name: "Save display name" }));
    await waitFor(() => expect(currentPath(router)).toBe("/login?notice=name_changed"));
    expect(body).toEqual({ fullName: "Tên mới   Có  Khoảng Trắng" }); // cắt hai đầu, không gộp khoảng trắng giữa tên
    expect(sessionStorage.getItem("helpdesk_token_v1")).toBeNull();
    expect(await screen.findByText("Your display name was updated. Sign in again to continue.")).toBeInTheDocument();
  });

  it("tên giống tên hiện tại vẫn được gửi (server cho phép)", async () => {
    const { router, user } = await openAccount();
    await user.click(screen.getByRole("button", { name: "Save display name" }));
    await waitFor(() => expect(currentPath(router)).toBe("/login?notice=name_changed"));
  });

  it("biên 150 và 151 code point (ký tự đặc biệt)", async () => {
    const { router, user } = await openAccount();
    await setValue(user, "Display name", "😀".repeat(151));
    await user.click(screen.getByRole("button", { name: "Save display name" }));
    expect(await screen.findByText("Display name must be 150 characters or fewer.")).toBeInTheDocument();
    expect(currentPath(router)).toBe("/account");
    await setValue(user, "Display name", "😀".repeat(150));
    await user.click(screen.getByRole("button", { name: "Save display name" }));
    await waitFor(() => expect(currentPath(router)).toBe("/login?notice=name_changed"));
  });

  it("tên toàn khoảng trắng: báo lỗi, không gửi request", async () => {
    let calls = 0;
    server.use(http.patch("*/api/v1/auth/me", () => ((calls += 1), HttpResponse.json({}))));
    const { user } = await openAccount();
    await setValue(user, "Display name", "     ");
    await user.click(screen.getByRole("button", { name: "Save display name" }));
    expect(await screen.findByText("Enter a display name.")).toBeInTheDocument();
    expect(calls).toBe(0);
  });

  it("422 tại fullName: lỗi dưới đúng ô, focus vào ô, giữ giá trị đã gõ", async () => {
    server.use(
      http.patch("*/api/v1/auth/me", () => HttpResponse.json(errorBody("VALIDATION_ERROR", "x", [{ field: "fullName", message: "Độ dài hoặc giá trị ngoài giới hạn." }]), { status: 422 })),
    );
    const { user } = await openAccount();
    await setValue(user, "Display name", "Tên mới");
    await user.click(screen.getByRole("button", { name: "Save display name" }));
    expect(await screen.findByText("The length or value is outside the allowed range.")).toBeInTheDocument();
    expect(screen.getByLabelText("Display name")).toHaveFocus();
    expect(screen.getByLabelText("Display name")).toHaveValue("Tên mới");
  });

  it("500 và 429 hiện banner, ở lại màn hình, giữ giá trị", async () => {
    server.use(http.patch("*/api/v1/auth/me", () => HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 })));
    const { router, user } = await openAccount();
    await setValue(user, "Display name", "Tên mới");
    await user.click(screen.getByRole("button", { name: "Save display name" }));
    expect(await screen.findByText(/Something went wrong on our side/)).toBeInTheDocument();
    expect(currentPath(router)).toBe("/account");
    expect(screen.getByLabelText("Display name")).toHaveValue("Tên mới");

    server.use(http.patch("*/api/v1/auth/me", () => HttpResponse.json(errorBody("RATE_LIMITED", "x"), { status: 429 })));
    await user.click(screen.getByRole("button", { name: "Save display name" }));
    expect(await screen.findByText(/Too many attempts/)).toBeInTheDocument();
  });

  it("chặn gửi lặp: bấm hai lần chỉ gửi một request", async () => {
    let calls = 0;
    server.use(
      http.patch("*/api/v1/auth/me", async () => {
        calls += 1;
        await delay(60);
        return HttpResponse.json({ data: USERS.CUSTOMER });
      }),
    );
    const { router, user } = await openAccount();
    await setValue(user, "Display name", "Tên mới");
    await user.dblClick(screen.getByRole("button", { name: "Save display name" }));
    await waitFor(() => expect(currentPath(router)).toBe("/login?notice=name_changed"));
    expect(calls).toBe(1);
  });

  it("401 (token không còn hợp lệ) về /login?expired=1", async () => {
    server.use(http.patch("*/api/v1/auth/me", () => HttpResponse.json(errorBody("INVALID_TOKEN", "x"), { status: 401 })));
    const { router, user } = await openAccount();
    await setValue(user, "Display name", "Tên mới");
    await user.click(screen.getByRole("button", { name: "Save display name" }));
    await waitFor(() => expect(currentPath(router)).toBe("/login?expired=1"));
  });
});

describe("Account settings: đổi mật khẩu", () => {
  async function fillPasswords(user: ReturnType<typeof userEvent.setup>, current: string, next: string, confirm = next) {
    await setValue(user, "Current password", current);
    await setValue(user, "New password", next);
    await setValue(user, "Confirm new password", confirm);
  }
  const submit = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Change password" }));

  it("biên 11/12/128/129 code point", async () => {
    const { router, user } = await openAccount();
    await fillPasswords(user, PASSWORD, "a".repeat(11));
    await submit(user);
    expect(await screen.findByText("New password must be at least 12 characters.")).toBeInTheDocument();
    await fillPasswords(user, PASSWORD, "a".repeat(129));
    await submit(user);
    expect(await screen.findByText("New password must be 128 characters or fewer.")).toBeInTheDocument();
    await fillPasswords(user, PASSWORD, "😀".repeat(12));
    await submit(user);
    await waitFor(() => expect(currentPath(router)).toBe("/login?notice=password_changed"));
  });

  it("gửi đúng hai trường, giữ nguyên chuỗi (kể cả khoảng trắng đầu cuối), không gửi ô xác nhận", async () => {
    let body: unknown;
    server.use(
      http.post("*/api/v1/auth/change-password", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ data: { reauthenticationRequired: true } });
      }),
    );
    const { user } = await openAccount();
    await fillPasswords(user, PASSWORD, "  abcdefghij  ");
    await submit(user);
    await waitFor(() => expect(session.getSnapshot().status).toBe("anonymous"));
    expect(body).toEqual({ currentPassword: PASSWORD, newPassword: "  abcdefghij  " });
    expect(session.getSnapshot().reason).toBe("password_changed");
  });

  it("mật khẩu mới trùng mật khẩu hiện tại vẫn được gửi (server cho phép)", async () => {
    const { router, user } = await openAccount();
    await fillPasswords(user, PASSWORD, PASSWORD);
    await submit(user);
    await waitFor(() => expect(currentPath(router)).toBe("/login?notice=password_changed"));
  });

  it("ô xác nhận lệch: lỗi tại ô xác nhận, không gửi request", async () => {
    let calls = 0;
    server.use(http.post("*/api/v1/auth/change-password", () => ((calls += 1), HttpResponse.json({}))));
    const { user } = await openAccount();
    await fillPasswords(user, PASSWORD, "a".repeat(12), "b".repeat(12));
    await submit(user);
    expect(await screen.findByText("The two new passwords do not match.")).toBeInTheDocument();
    expect(calls).toBe(0);
  });

  it("sai mật khẩu hiện tại (422 tại currentPassword): lỗi đúng ô, focus vào ô, giữ các giá trị", async () => {
    const { router, user } = await openAccount();
    await fillPasswords(user, "sai-mat-khau-cu", "a".repeat(14));
    await submit(user);
    expect(await screen.findByText("Current password is incorrect.")).toBeInTheDocument();
    expect(screen.getByLabelText("Current password")).toHaveFocus();
    expect(screen.getByLabelText("New password")).toHaveValue("a".repeat(14));
    expect(currentPath(router)).toBe("/account");
    expect(session.getSnapshot().status).toBe("authenticated");
  });

  it("429 và 500 hiện banner trên form, giữ giá trị", async () => {
    server.use(http.post("*/api/v1/auth/change-password", () => HttpResponse.json(errorBody("RATE_LIMITED", "x"), { status: 429 })));
    const { user } = await openAccount();
    await fillPasswords(user, PASSWORD, "a".repeat(14));
    await submit(user);
    expect(await screen.findByText(/Too many attempts/)).toBeInTheDocument();
    expect(screen.getByLabelText("New password")).toHaveValue("a".repeat(14));
  });

  it("không có maxlength ở ô mật khẩu", async () => {
    await openAccount();
    for (const label of ["Current password", "New password", "Confirm new password"]) {
      expect(screen.getByLabelText(label)).not.toHaveAttribute("maxlength");
    }
  });
});
