import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { HttpResponse, delay, http } from "msw";
import { USERS } from "../mocks/fixtures";
import { server } from "../mocks/server";
import { session } from "../session/session";
import { currentPath, renderApp, signInAs } from "../test/utils";

describe("App Shell", () => {
  it("Admin review (desktop): breadcrumb Pending review / #id và mục Pending review sáng trong sidebar", async () => {
    signInAs("ADMIN");
    renderApp("/admin/tickets/104");
    const crumb = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumb).getByRole("link", { name: "Pending review" })).toHaveAttribute("href", "/admin/review");
    expect(within(crumb).getByText("#104")).toHaveAttribute("aria-current", "page");
    const nav = screen.getByRole("navigation", { name: "Admin navigation" });
    expect(within(nav).getByRole("link", { name: "Pending review" })).toHaveClass("bg-light-selected");
    expect(within(nav).getByRole("link", { name: "All tickets" })).not.toHaveClass("bg-light-selected");
  });

  it("Admin review mở từ All tickets: breadcrumb và mục sáng là All tickets", async () => {
    signInAs("ADMIN");
    renderApp("/admin/tickets");
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole("link", { name: "Cannot export invoices" }))[0]!);
    const crumb = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumb).getByRole("link", { name: "All tickets" })).toHaveAttribute("href", "/admin/tickets");
    const nav = screen.getByRole("navigation", { name: "Admin navigation" });
    expect(within(nav).getByRole("link", { name: "All tickets" })).toHaveClass("bg-light-selected");
    expect(within(nav).getByRole("link", { name: "Pending review" })).not.toHaveClass("bg-light-selected");
  });

  it.each([
    ["102", "Accepted"],
    ["101", "Rejected"],
  ])("deep link tới ticket %s (%s): breadcrumb và mục sáng là All tickets, không ghi Pending review", async (id) => {
    signInAs("ADMIN");
    renderApp(`/admin/tickets/${id}`);
    const crumb = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumb).getByRole("link", { name: "All tickets" })).toHaveAttribute("href", "/admin/tickets");
    expect(within(crumb).queryByText("Pending review")).not.toBeInTheDocument();
    expect(within(crumb).getByText(`#${id}`)).toHaveAttribute("aria-current", "page");
    const nav = screen.getByRole("navigation", { name: "Admin navigation" });
    expect(within(nav).getByRole("link", { name: "All tickets" })).toHaveClass("bg-light-selected");
    expect(within(nav).getByRole("link", { name: "Pending review" })).not.toHaveClass("bg-light-selected");
  });

  it("deep link: trong lúc tải chưa hiện breadcrumb và không mục nào sáng; có dữ liệu mới hiện", async () => {
    server.use(http.get("*/api/v1/tickets/104", async () => { await delay(150); return undefined; }));
    signInAs("ADMIN");
    renderApp("/admin/tickets/104");
    const nav = await screen.findByRole("navigation", { name: "Admin navigation" });
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).not.toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Pending review" })).not.toHaveClass("bg-light-selected");
    expect(within(nav).getByRole("link", { name: "All tickets" })).not.toHaveClass("bg-light-selected");
    expect(await screen.findByRole("navigation", { name: "Breadcrumb" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Pending review" })).toHaveClass("bg-light-selected");
  });

  it("deep link tới ticket không tồn tại: không hiện breadcrumb", async () => {
    signInAs("ADMIN");
    renderApp("/admin/tickets/99999");
    await screen.findByRole("navigation", { name: "Admin navigation" });
    await screen.findByText(/not found/i);
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).not.toBeInTheDocument();
  });

  it("mở từ Pending review: breadcrumb Pending review", async () => {
    signInAs("ADMIN");
    renderApp("/admin/review");
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole("link", { name: "Cannot export invoices" }))[0]!);
    const crumb = await screen.findByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumb).getByRole("link", { name: "Pending review" })).toHaveAttribute("href", "/admin/review");
  });

  it("Admin: sidebar có nhóm Operations và Administration", async () => {
    signInAs("ADMIN");
    renderApp("/admin");
    const nav = await screen.findByRole("navigation", { name: "Admin navigation" });
    for (const label of ["Overview & reports", "Pending review", "All tickets", "Ready to close", "Users", "Projects", "Support policies", "Default SLAs", "Audit log"]) {
      expect(within(nav).getByRole("link", { name: label })).toBeInTheDocument();
    }
    expect(within(nav).getByText("Operations")).toBeInTheDocument();
    expect(within(nav).getByText("Administration")).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Overview & reports" })).toHaveAttribute("aria-current", "page");
  });

  it("Agent có Work queue, My claims, My report; Customer có thanh điều hướng mỏng với My requests", async () => {
    signInAs("AGENT");
    const agent = renderApp("/agent/queue");
    const nav = await screen.findByRole("navigation", { name: "Agent navigation" });
    expect(within(nav).getAllByRole("link")).toHaveLength(3);
    for (const label of ["Work queue", "My claims", "My report"]) expect(within(nav).getByRole("link", { name: label })).toBeInTheDocument();
    agent.unmount();
    session.clear("signed-out");
    signInAs("CUSTOMER");
    renderApp("/customer/requests");
    const top = await screen.findByRole("navigation", { name: "Customer navigation" });
    expect(within(top).getByRole("link", { name: "My requests" })).toBeInTheDocument();
  });

  it("drawer mobile: mở bằng nút, đóng bằng Escape và bằng chạm nền mờ", async () => {
    signInAs("ADMIN");
    renderApp("/admin");
    const user = userEvent.setup();
    const openButton = await screen.findByRole("button", { name: "Open navigation menu" });
    expect(openButton).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("drawer-backdrop")).not.toBeInTheDocument();

    await user.click(openButton);
    expect(openButton).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("drawer-backdrop")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("drawer-backdrop")).not.toBeInTheDocument();
    expect(openButton).toHaveFocus();

    await user.click(openButton);
    await user.click(screen.getByTestId("drawer-backdrop"));
    expect(screen.queryByTestId("drawer-backdrop")).not.toBeInTheDocument();
  });

  describe("drawer mobile: focus", () => {
    async function openDrawer(path = "/admin", role: "ADMIN" | "AGENT" = "ADMIN") {
      signInAs(role);
      const view = renderApp(path);
      const user = userEvent.setup();
      const openButton = await screen.findByRole("button", { name: "Open navigation menu" });
      openButton.focus();
      await user.keyboard("{Enter}");
      return { ...view, user, openButton, aside: document.getElementById("app-sidebar") as HTMLElement };
    }

    it("mở bằng bàn phím: focus vào nút Close, drawer là dialog modal, phần còn lại inert", async () => {
      const { openButton, aside } = await openDrawer();
      expect(screen.getByRole("button", { name: "Close navigation menu" })).toHaveFocus();
      expect(aside).toHaveAttribute("role", "dialog");
      expect(aside).toHaveAttribute("aria-modal", "true");
      expect(openButton.closest("[inert]")).not.toBeNull();
    });

    it("Tab và Shift+Tab xoay vòng trong drawer", async () => {
      const { user, aside } = await openDrawer("/admin");
      const focusables = Array.from(aside.querySelectorAll<HTMLElement>("a[href], button"));
      const first = focusables[0] as HTMLElement;
      const last = focusables[focusables.length - 1] as HTMLElement;
      for (let i = 0; i < focusables.length * 2 + 3; i += 1) {
        await user.tab();
        expect(aside.contains(document.activeElement)).toBe(true);
      }
      last.focus();
      await user.tab();
      expect(first).toHaveFocus();
      await user.tab({ shift: true });
      expect(last).toHaveFocus();
      for (let i = 0; i < focusables.length + 2; i += 1) {
        await user.tab({ shift: true });
        expect(aside.contains(document.activeElement)).toBe(true);
      }
    });

    it("Escape, nút X và nền mờ trả focus về nút mở", async () => {
      const { user, openButton } = await openDrawer();
      await user.keyboard("{Escape}");
      expect(screen.queryByTestId("drawer-backdrop")).not.toBeInTheDocument();
      expect(openButton).toHaveFocus();

      await user.click(openButton);
      await user.click(screen.getByRole("button", { name: "Close navigation menu" }));
      expect(openButton).toHaveFocus();

      await user.click(openButton);
      await user.click(screen.getByTestId("drawer-backdrop"));
      expect(screen.queryByTestId("drawer-backdrop")).not.toBeInTheDocument();
      expect(openButton).toHaveFocus();
    });

    it("chọn link sang route khác: drawer đóng, focus tới nội dung trang đích", async () => {
      const { user, router } = await openDrawer("/admin");
      await user.click(within(document.getElementById("app-sidebar") as HTMLElement).getByRole("link", { name: "Users" }));
      await waitFor(() => expect(currentPath(router)).toBe("/admin/users"));
      expect(screen.queryByTestId("drawer-backdrop")).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole("main")).toHaveFocus());
    });

    it("chọn link của route đang mở: drawer đóng, focus về nút mở", async () => {
      const { user, router, openButton } = await openDrawer("/admin");
      await user.click(within(document.getElementById("app-sidebar") as HTMLElement).getByRole("link", { name: "Overview & reports" }));
      expect(currentPath(router)).toBe("/admin");
      expect(screen.queryByTestId("drawer-backdrop")).not.toBeInTheDocument();
      expect(openButton).toHaveFocus();
    });

    it("Agent: cùng hành vi (focus vào Close, trả focus khi Escape)", async () => {
      const { user, openButton } = await openDrawer("/agent/queue", "AGENT");
      expect(screen.getByRole("button", { name: "Close navigation menu" })).toHaveFocus();
      await user.keyboard("{Escape}");
      expect(openButton).toHaveFocus();
    });

    it("nới viewport lên desktop (lg): drawer đóng, không giữ bẫy focus", async () => {
      let listener: ((event: { matches: boolean }) => void) | undefined;
      const original = window.matchMedia;
      window.matchMedia = ((query: string) => ({
        matches: false,
        media: query,
        addEventListener: (_type: string, fn: (event: { matches: boolean }) => void) => (listener = fn),
        removeEventListener: () => undefined,
      })) as unknown as typeof window.matchMedia;
      try {
        const { user } = await openDrawer("/admin");
        expect(screen.getByTestId("drawer-backdrop")).toBeInTheDocument();
        act(() => listener?.({ matches: true }));
        expect(screen.queryByTestId("drawer-backdrop")).not.toBeInTheDocument();
        expect(document.getElementById("app-sidebar")).not.toHaveAttribute("role");
        await user.tab();
        await user.tab({ shift: true });
        expect(document.querySelector("[inert]")).toBeNull();
      } finally {
        window.matchMedia = original;
      }
    });
  });

  it("menu tài khoản: tên, email, vai trò, Account settings; Escape đóng và trả focus", async () => {
    signInAs("CUSTOMER");
    renderApp("/customer/requests");
    const user = userEvent.setup();
    const button = await screen.findByRole("button", { name: "Account menu" });
    await user.click(button);
    const menu = document.getElementById("account-menu") as HTMLElement;
    expect(within(menu).getByText(USERS.CUSTOMER.fullName)).toBeInTheDocument();
    expect(within(menu).getByText(USERS.CUSTOMER.email)).toBeInTheDocument();
    expect(within(menu).getByText("Customer")).toBeInTheDocument();
    expect(within(menu).getByRole("link", { name: /Account settings/ })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(document.getElementById("account-menu")).toBeNull();
    expect(button).toHaveFocus();
  });

  it("theme: mặc định Dark, đổi sang Light lưu theo người dùng và áp vào <html>", async () => {
    signInAs("ADMIN");
    renderApp("/admin");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Switch to light theme" }));
    expect(document.documentElement).not.toHaveClass("dark");
    expect(localStorage.getItem("helpdesk_theme_v1")).toBe("light");
    expect(localStorage.getItem(`helpdesk_theme_v1:${USERS.ADMIN.id}`)).toBe("light");
    expect(screen.getByRole("button", { name: "Switch to dark theme" })).toBeInTheDocument();
  });

  it("Sign out xóa token và dữ liệu theo tài khoản rồi về /login", async () => {
    signInAs("ADMIN");
    sessionStorage.setItem("helpdesk_draft_x", "1");
    const { router } = renderApp("/admin");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Account menu" }));
    await user.click(screen.getByRole("button", { name: /Sign out/ }));
    await waitFor(() => expect(currentPath(router)).toBe("/login"));
    expect(sessionStorage.getItem("helpdesk_token_v1")).toBeNull();
    expect(sessionStorage.getItem("helpdesk_draft_x")).toBeNull();
  });

  it("Account settings dùng thanh mỏng có Back to workspace về trang chủ vai trò", async () => {
    signInAs("AGENT");
    const { router } = renderApp("/account");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("link", { name: "Back to workspace" }));
    expect(currentPath(router)).toBe("/agent/queue");
  });
});
