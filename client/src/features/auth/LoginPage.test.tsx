import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, delay, http } from "msw";
import { describe, expect, it } from "vitest";

import { PASSWORD, USERS } from "../../mocks/fixtures";
import { errorBody } from "../../mocks/handlers";
import { server } from "../../mocks/server";
import { session } from "../../session/session";
import { currentPath, renderApp } from "../../test/utils";

async function fill(email: string, password: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Email"), email);
  await user.type(screen.getByLabelText("Password"), password);
  return user;
}

describe("Sign in", () => {
  it.each([
    ["CUSTOMER", "/customer/requests"],
    ["AGENT", "/agent/queue"],
    ["ADMIN", "/admin"],
  ] as const)("đăng nhập thành công với %s: lưu token, vào trang chủ vai trò", async (role, home) => {
    const { router } = renderApp("/login");
    const user = await fill(USERS[role].email, PASSWORD);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(currentPath(router)).toBe(home));
    expect(sessionStorage.getItem("helpdesk_token_v1")).toBe(`token-${role.toLowerCase()}-1`);
    expect(session.getSnapshot().user).toEqual(USERS[role]);
  });

  it("để trống thì báo lỗi tại ô và không gửi request", async () => {
    let calls = 0;
    server.use(http.post("*/api/v1/auth/login", () => ((calls += 1), HttpResponse.json({}))));
    renderApp("/login");
    await userEvent.setup().click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Enter your email.")).toBeInTheDocument();
    expect(calls).toBe(0);
  });

  it("sai thông tin: lỗi chung trên form, ở lại trang, không có token", async () => {
    const { router } = renderApp("/login");
    const user = await fill("customer@example.test", "sai-mat-khau");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password.");
    expect(currentPath(router)).toBe("/login");
    expect(sessionStorage.getItem("helpdesk_token_v1")).toBeNull();
    expect(screen.getByLabelText("Email")).toHaveValue("customer@example.test");
  });

  describe("422 VALIDATION_ERROR theo error.details (field của backend: email, password)", () => {
    const validation = (details: { field: string; message: string }[]) =>
      http.post("*/api/v1/auth/login", () => HttpResponse.json(errorBody("VALIDATION_ERROR", "x", details), { status: 422 }));

    it("email sai định dạng: lỗi dưới ô Email, focus Email, giữ giá trị, không có banner chung", async () => {
      server.use(validation([{ field: "email", message: "Định dạng không hợp lệ." }]));
      const { router } = renderApp("/login");
      const user = await fill("abc", PASSWORD);
      await user.click(screen.getByRole("button", { name: "Sign in" }));
      expect(await screen.findByText("The format isn't valid.")).toBeInTheDocument();
      expect(screen.getByLabelText("Email")).toHaveFocus();
      expect(screen.getByLabelText("Email")).toHaveValue("abc");
      expect(screen.getByLabelText("Password")).toHaveValue(PASSWORD);
      expect(screen.queryByText(/Something went wrong/)).not.toBeInTheDocument();
      expect(currentPath(router)).toBe("/login");
      expect(sessionStorage.getItem("helpdesk_token_v1")).toBeNull();
    });

    it("cả email và password lỗi: hiện cả hai, focus Email trước", async () => {
      server.use(validation([{ field: "password", message: "Trường bắt buộc hoặc sai kiểu dữ liệu." }, { field: "email", message: "Giá trị không hợp lệ." }]));
      renderApp("/login");
      const user = await fill("abc", "x");
      await user.click(screen.getByRole("button", { name: "Sign in" }));
      expect(await screen.findByText("The value isn't valid.")).toBeInTheDocument();
      expect(screen.getByText("This field is required or has the wrong type.")).toBeInTheDocument();
      expect(screen.getByLabelText("Email")).toHaveFocus();
    });

    it("chỉ password lỗi: focus Password", async () => {
      server.use(validation([{ field: "password", message: "Độ dài hoặc giá trị ngoài giới hạn." }]));
      renderApp("/login");
      const user = await fill("customer@example.test", "x");
      await user.click(screen.getByRole("button", { name: "Sign in" }));
      expect(await screen.findByText("The length or value is outside the allowed range.")).toBeInTheDocument();
      expect(screen.getByLabelText("Password")).toHaveFocus();
      expect(screen.getByLabelText("Email")).toHaveValue("customer@example.test");
    });

    it("field lạ hoặc không có details: banner form, giữ giá trị", async () => {
      server.use(validation([{ field: "body", message: "x" }]));
      renderApp("/login");
      const user = await fill("customer@example.test", PASSWORD);
      await user.click(screen.getByRole("button", { name: "Sign in" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Check the information you entered and try again.");
      expect(screen.getByLabelText("Email")).toHaveValue("customer@example.test");
    });

    it("gửi lại sau lỗi 422 xóa lỗi cũ và đăng nhập được", async () => {
      server.use(validation([{ field: "email", message: "Định dạng không hợp lệ." }]));
      const { router } = renderApp("/login");
      const user = await fill("abc", PASSWORD);
      await user.click(screen.getByRole("button", { name: "Sign in" }));
      expect(await screen.findByText("The format isn't valid.")).toBeInTheDocument();
      server.resetHandlers();
      await user.clear(screen.getByLabelText("Email"));
      await user.type(screen.getByLabelText("Email"), "customer@example.test");
      await user.click(screen.getByRole("button", { name: "Sign in" }));
      await waitFor(() => expect(currentPath(router)).toBe("/customer/requests"));
    });
  });

  it("429: báo thử lại sau", async () => {
    server.use(http.post("*/api/v1/auth/login", () => HttpResponse.json(errorBody("RATE_LIMITED", "x"), { status: 429, headers: { "Retry-After": "600" } })));
    renderApp("/login");
    const user = await fill("customer@example.test", PASSWORD);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Too many sign-in attempts.*10 min/);
  });

  it("backend không khả dụng: báo không kết nối được", async () => {
    server.use(http.post("*/api/v1/auth/login", () => HttpResponse.error()));
    renderApp("/login");
    const user = await fill("customer@example.test", PASSWORD);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach the server.");
  });

  it("6. bấm đăng nhập hai lần liên tiếp: chỉ một request được gửi và nút bị khóa khi đang chờ", async () => {
    let calls = 0;
    server.use(
      http.post("*/api/v1/auth/login", async () => {
        calls += 1;
        await delay(80);
        return HttpResponse.json({ data: { accessToken: "token-customer-1", tokenType: "Bearer", expiresIn: 3600, user: USERS.CUSTOMER } });
      }),
    );
    const { router } = renderApp("/login");
    const user = await fill("customer@example.test", PASSWORD);
    const button = screen.getByRole("button", { name: "Sign in" });
    await user.dblClick(button);
    expect(screen.getByRole("button", { name: "Signing in..." })).toBeDisabled();
    await waitFor(() => expect(currentPath(router)).toBe("/customer/requests"));
    expect(calls).toBe(1);
  });

  it("?expired=1 hiện banner phiên hết hạn; ?notice= hiện banner thành công và ưu tiên hơn", async () => {
    const first = renderApp("/login?expired=1");
    expect(screen.getByText("Your session expired. Sign in again to continue.")).toBeInTheDocument();
    first.unmount();
    renderApp("/login?notice=password_changed&expired=1");
    expect(screen.getByText("Your password was changed. Sign in again with your new password.")).toBeInTheDocument();
    expect(screen.queryByText("Your session expired. Sign in again to continue.")).not.toBeInTheDocument();
  });

  describe("Gợi ý email dùng thử", () => {
    const EMAILS = ["admin01@demo.example.test", "agent01@demo.example.test", "customer01@demo.example.test"];
    const optionNames = () => screen.getAllByRole("option").map((o) => o.textContent);

    it("bấm vào ô Email: hiện đủ 3 email (admin, agent, customer); không có khối hay nút tài khoản dùng thử", async () => {
      renderApp("/login");
      const email = screen.getByRole("combobox", { name: "Email" });
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
      await userEvent.setup().click(email);
      expect(screen.getByRole("listbox")).toBeInTheDocument();
      expect(optionNames()).toEqual(EMAILS);
      expect(email).toHaveAttribute("aria-expanded", "true");
      expect(email).toHaveAttribute("autocomplete", "off");
      expect(screen.queryByText("Tài khoản dùng thử")).not.toBeInTheDocument();
      expect(screen.getAllByRole("button")).toHaveLength(2); // chỉ nút đổi giao diện và Sign in
    });

    it("chọn bằng chuột: điền email, đóng danh sách, focus sang Password, mật khẩu để trống, không gửi request", async () => {
      let calls = 0;
      server.use(http.post("*/api/v1/auth/login", () => ((calls += 1), HttpResponse.json({}))));
      renderApp("/login");
      const user = userEvent.setup();
      await user.click(screen.getByRole("combobox", { name: "Email" }));
      await user.click(screen.getByRole("option", { name: "agent01@demo.example.test" }));
      expect(screen.getByLabelText("Email")).toHaveValue("agent01@demo.example.test");
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Password")).toHaveFocus();
      expect(screen.getByLabelText("Password")).toHaveValue("");
      expect(calls).toBe(0);
    });

    it("chọn bằng bàn phím: mũi tên xuống, Enter chọn mục đang chọn; Escape đóng danh sách", async () => {
      renderApp("/login");
      const user = userEvent.setup();
      await user.click(screen.getByRole("combobox", { name: "Email" }));
      await user.keyboard("{ArrowDown}{ArrowDown}");
      expect(screen.getByRole("option", { name: EMAILS[1] })).toHaveAttribute("aria-selected", "true");
      await user.keyboard("{Enter}");
      expect(screen.getByLabelText("Email")).toHaveValue(EMAILS[1]);
      expect(screen.getByLabelText("Password")).toHaveFocus();
      await user.click(screen.getByLabelText("Email"));
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument(); // đã đúng một email gợi ý: không còn mục khác khớp
      await user.clear(screen.getByLabelText("Email"));
      expect(screen.getByRole("listbox")).toBeInTheDocument();
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    });

    it("gõ thì lọc theo chữ đã gõ; gõ email khác thì không còn gợi ý", async () => {
      renderApp("/login");
      const user = userEvent.setup();
      await user.type(screen.getByRole("combobox", { name: "Email" }), "cus");
      expect(optionNames()).toEqual([EMAILS[2]]);
      await user.type(screen.getByLabelText("Email"), "x");
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    });

    it("Enter khi chưa chọn mục nào vẫn gửi form như bình thường", async () => {
      let calls = 0;
      server.use(http.post("*/api/v1/auth/login", () => ((calls += 1), HttpResponse.json(errorBody("INVALID_CREDENTIALS", "x"), { status: 401 }))));
      renderApp("/login");
      const user = userEvent.setup();
      await user.type(screen.getByLabelText("Password"), "x");
      await user.type(screen.getByRole("combobox", { name: "Email" }), "cus"); // danh sách đang mở, chưa chọn mục nào
      expect(screen.getByRole("listbox")).toBeInTheDocument();
      await user.keyboard("{Enter}");
      expect(await screen.findByText("Invalid email or password.")).toBeInTheDocument();
      expect(calls).toBe(1);
    });

    it("chọn gợi ý rồi nhập mật khẩu: request gửi đúng email và mật khẩu người dùng gõ; mã nguồn không chứa mật khẩu", async () => {
      let sent: { email?: string; password?: string } | null = null;
      server.use(
        http.post("*/api/v1/auth/login", async ({ request }) => {
          sent = (await request.json()) as { email?: string; password?: string };
          return HttpResponse.json({ data: { accessToken: "token-customer-1", tokenType: "Bearer", expiresIn: 3600, user: USERS.CUSTOMER } });
        }),
      );
      const { router } = renderApp("/login");
      const user = userEvent.setup();
      await user.click(screen.getByRole("combobox", { name: "Email" }));
      await user.click(screen.getByRole("option", { name: EMAILS[2] as string }));
      expect(document.body.innerHTML).not.toContain(PASSWORD);
      await user.type(screen.getByLabelText("Password"), "mat-khau-nguoi-dung-go");
      await user.click(screen.getByRole("button", { name: "Sign in" }));
      await waitFor(() => expect(currentPath(router)).toBe("/customer/requests"));
      expect(sent).toEqual({ email: EMAILS[2], password: "mat-khau-nguoi-dung-go" });
    });
  });

  it("không có liên kết Sign up hoặc Register", () => {
    renderApp("/login");
    expect(screen.queryByText(/sign up|register|create account/i)).not.toBeInTheDocument();
  });
});
