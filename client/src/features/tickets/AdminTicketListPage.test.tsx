import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, delay, http } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "../../mocks/server";
import { store } from "../../mocks/tickets";
import { currentPath, renderApp, signInAs } from "../../test/utils";

const rowsOf = () => within(screen.getByRole("table")).getAllByRole("row").slice(1);

function seedMany(count: number) {
  store.tickets = Array.from({ length: count }, (_, index) => ({
    ...store.tickets[0]!,
    id: String(500 + index),
    subject: `Bulk ${String(index).padStart(3, "0")}`,
    createdAt: new Date(Date.UTC(2026, 11, 1, 0, index)).toISOString(),
    updatedAt: new Date(Date.UTC(2026, 11, 1, 0, index)).toISOString(),
  }));
}

describe("Admin: Pending review", () => {
  it("chỉ liệt kê ticket Pending review, mới nhất trước, mỗi dòng liên kết tới màn xét duyệt", async () => {
    signInAs("ADMIN");
    renderApp("/admin/review");
    expect(await screen.findByRole("heading", { level: 1, name: "Pending review" })).toBeInTheDocument();
    await waitFor(() => expect(rowsOf()).toHaveLength(2));
    const rows = rowsOf();
    expect(within(rows[0]!).getByText("#104")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("#103")).toBeInTheDocument();
    expect(within(rows[0]!).getByRole("link", { name: "Cannot export invoices" })).toHaveAttribute("href", "/admin/tickets/104");
    expect(screen.queryByText("Report totals are wrong")).not.toBeInTheDocument();
    expect(screen.getByText("Showing 1–2 of 2 · Page 1 of 1")).toBeInTheDocument();
  });

  it("đang tải: hiện skeleton có nhãn trạng thái", () => {
    signInAs("ADMIN");
    renderApp("/admin/review");
    expect(screen.getByRole("status", { name: "Loading tickets" })).toBeInTheDocument();
  });

  it("danh sách rỗng: thông điệp riêng và không có bảng", async () => {
    store.tickets = store.tickets.filter((t) => t.intakeStatus !== "PENDING_REVIEW");
    signInAs("ADMIN");
    renderApp("/admin/review");
    expect(await screen.findByText("No pending review tickets.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("tìm kiếm không có kết quả: thông điệp 'No matching' và Clear filters trả lại danh sách", async () => {
    signInAs("ADMIN");
    renderApp("/admin/review");
    const user = userEvent.setup();
    await waitFor(() => expect(rowsOf()).toHaveLength(2));
    await user.type(screen.getByRole("searchbox", { name: "Search by subject" }), "zzz-none");
    expect(await screen.findByText("No matching tickets. Clear the search to see all pending tickets.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(rowsOf()).toHaveLength(2));
  });

  it("lỗi 500: có Try again và giữ bộ lọc; thử lại thành công", async () => {
    let fail = true;
    server.use(http.get("*/api/v1/tickets", () => (fail ? HttpResponse.json({ error: { code: "INTERNAL_ERROR", message: "x" } }, { status: 500 }) : undefined)));
    signInAs("ADMIN");
    renderApp("/admin/review");
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong on our side");
    fail = false;
    server.resetHandlers();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(rowsOf()).toHaveLength(2));
  });

  it("phân trang 20 dòng; đổi thứ tự về trang 1", async () => {
    seedMany(45);
    signInAs("ADMIN");
    renderApp("/admin/review");
    const user = userEvent.setup();
    await waitFor(() => expect(rowsOf()).toHaveLength(20));
    expect(screen.getByText("Showing 1–20 of 45 · Page 1 of 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Showing 21–40 of 45 · Page 2 of 3")).toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "Sort tickets" }), "Created: Oldest");
    expect(await screen.findByText("Showing 1–20 of 45 · Page 1 of 3")).toBeInTheDocument();
    expect(within(rowsOf()[0]!).getByText("Bulk 000")).toBeInTheDocument();
  });

  it("response cũ không ghi đè kết quả mới khi đổi tìm kiếm liên tiếp", async () => {
    server.use(
      http.get("*/api/v1/tickets", async ({ request }) => {
        const q = new URL(request.url).searchParams.get("q");
        if (q === "Cannot") {
          await delay(400);
          return HttpResponse.json({ data: [{ id: "104", subject: "OLD-RESULT", intakeStatus: "PENDING_REVIEW", processingStatus: null, priority: null, createdAt: "2026-12-05T14:20:00.000Z", updatedAt: "2026-12-05T14:20:00.000Z" }], pagination: { page: 1, pageSize: 20, total: 1 } });
        }
        return undefined;
      }),
    );
    signInAs("ADMIN");
    renderApp("/admin/review");
    const user = userEvent.setup();
    await waitFor(() => expect(rowsOf()).toHaveLength(2));
    const box = screen.getByRole("searchbox", { name: "Search by subject" });
    await user.type(box, "Cannot");
    await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument());
    await user.clear(box);
    await user.type(box, "Login");
    await waitFor(() => expect(rowsOf()).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(screen.queryByText("OLD-RESULT")).not.toBeInTheDocument();
    expect(within(rowsOf()[0]!).getByText("Login page is slow")).toBeInTheDocument();
  });

  it("chuỗi tìm kiếm quá 200 ký tự: báo lỗi, không gửi request mới", async () => {
    signInAs("ADMIN");
    renderApp("/admin/review");
    await waitFor(() => expect(rowsOf()).toHaveLength(2));
    const calls: string[] = [];
    server.use(http.get("*/api/v1/tickets", ({ request }) => ((calls.push(request.url), undefined))));
    const box = screen.getByRole("searchbox", { name: "Search by subject" });
    await userEvent.setup().click(box);
    await userEvent.setup().paste("x".repeat(201));
    expect(await screen.findByRole("alert")).toHaveTextContent("Search must be 200 characters or fewer.");
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(calls).toHaveLength(0);
  });
});

describe("Admin: All tickets", () => {
  it("liệt kê mọi trạng thái; lọc theo review, processing, priority gửi đúng query backend hỗ trợ", async () => {
    const urls: URL[] = [];
    server.use(http.get("*/api/v1/tickets", ({ request }) => ((urls.push(new URL(request.url)), undefined))));
    signInAs("ADMIN");
    renderApp("/admin/tickets");
    const user = userEvent.setup();
    await waitFor(() => expect(rowsOf()).toHaveLength(4));
    await user.selectOptions(screen.getByRole("combobox", { name: "Filter by review status" }), "Accepted");
    await waitFor(() => expect(rowsOf()).toHaveLength(1));
    await user.selectOptions(screen.getByRole("combobox", { name: "Filter by processing status" }), "Open");
    await user.selectOptions(screen.getByRole("combobox", { name: "Filter by priority" }), "High");
    await user.selectOptions(screen.getByRole("combobox", { name: "Sort tickets" }), "Created: Newest");
    await waitFor(() => {
      const last = urls.at(-1)!;
      expect(Object.fromEntries(last.searchParams)).toEqual({ page: "1", pageSize: "20", sort: "createdAt:desc", intakeStatus: "ACCEPTED", processingStatus: "OPEN", priority: "HIGH" });
    });
    expect(within(rowsOf()[0]!).getByText("Report totals are wrong")).toBeInTheDocument();
  });

  it("danh sách rỗng khi chưa có ticket nào", async () => {
    store.tickets = [];
    signInAs("ADMIN");
    renderApp("/admin/tickets");
    expect(await screen.findByText("No tickets yet.")).toBeInTheDocument();
  });

  it("phiên hết hiệu lực (401): về Sign in với ?expired=1", async () => {
    server.use(http.get("*/api/v1/tickets", () => HttpResponse.json({ error: { code: "INVALID_TOKEN", message: "x" } }, { status: 401 })));
    signInAs("ADMIN");
    const { router } = renderApp("/admin/tickets");
    await waitFor(() => expect(currentPath(router)).toBe("/login?expired=1"));
  });

  it.each([
    ["CUSTOMER", "/customer/requests"],
    ["AGENT", "/agent/queue"],
  ] as const)("%s không vào được danh sách Admin", async (role, home) => {
    signInAs(role);
    const { router } = renderApp("/admin/tickets");
    await waitFor(() => expect(currentPath(router)).toBe(home));
  });

  it("dữ liệu theo tài khoản bị xóa khi đăng xuất: không còn dòng của Admin trên màn kế tiếp", async () => {
    signInAs("ADMIN");
    const { queryClient } = renderApp("/admin/tickets");
    await waitFor(() => expect(rowsOf()).toHaveLength(4));
    expect(queryClient.getQueryCache().getAll().length).toBeGreaterThan(0);
    const { session } = await import("../../session/session");
    session.clear("signed-out");
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });
});

describe("Admin: thứ tự mặc định theo mẫu", () => {
  it("All tickets mặc định Updated: Newest (updatedAt:desc), chỉ có hai lựa chọn như mẫu", async () => {
    const urls: URL[] = [];
    server.use(http.get("*/api/v1/tickets", ({ request }) => ((urls.push(new URL(request.url)), undefined))));
    signInAs("ADMIN");
    renderApp("/admin/tickets");
    const select = await screen.findByRole("combobox", { name: "Sort tickets" });
    expect(select).toHaveDisplayValue("Updated: Newest");
    expect(within(select).getAllByRole("option").map((option) => option.textContent)).toEqual(["Updated: Newest", "Created: Newest"]);
    await waitFor(() => expect(urls.at(-1)?.searchParams.get("sort")).toBe("updatedAt:desc"));
  });

  it("Pending review giữ mặc định Created: Newest (createdAt:desc)", async () => {
    const urls: URL[] = [];
    server.use(http.get("*/api/v1/tickets", ({ request }) => ((urls.push(new URL(request.url)), undefined))));
    signInAs("ADMIN");
    renderApp("/admin/review");
    expect(await screen.findByRole("combobox", { name: "Sort tickets" })).toHaveDisplayValue("Created: Newest");
    await waitFor(() => expect(urls.at(-1)?.searchParams.get("sort")).toBe("createdAt:desc"));
  });
});

describe("Admin: bảng cuộn ngang theo mẫu (frame 9–10)", () => {
  it.each([
    ["/admin/tickets", "All tickets table"],
    ["/admin/review", "Pending review tickets table"],
  ])("%s: bảng nằm trong khung cuộn focus được bằng bàn phím, không còn danh sách thẻ riêng cho mobile", async (path, name) => {
    signInAs("ADMIN");
    renderApp(path);
    const region = await screen.findByRole("region", { name });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region).toHaveClass("overflow-x-auto");
    expect(within(region).getByRole("table")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Tickets" })).not.toBeInTheDocument();
    region.focus();
    expect(region).toHaveFocus();
  });
});

describe("Admin: Ready to close (GET /tickets?processingStatus=RESOLVED)", () => {
  it("gửi processingStatus=RESOLVED, không có bộ lọc, trạng thái rỗng rõ ràng", async () => {
    signInAs("ADMIN");
    let seen = "";
    server.use(http.get("*/api/v1/tickets", ({ request }) => { seen = new URL(request.url).search; return HttpResponse.json({ data: [], pagination: { page: 1, pageSize: 20, total: 0 } }); }));
    renderApp("/admin/ready-to-close");
    expect(await screen.findByRole("heading", { name: "Ready to close" })).toBeInTheDocument();
    expect(await screen.findByText("No tickets are waiting to be closed.")).toBeInTheDocument();
    expect(seen).toContain("processingStatus=RESOLVED");
    expect(seen).not.toContain("intakeStatus");
    expect(screen.queryByLabelText("Filter by processing status")).not.toBeInTheDocument();
  });
});
