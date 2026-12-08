import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { errorBody } from "../../mocks/errors";
import { server } from "../../mocks/server";
import { addAgentFixtures, store } from "../../mocks/tickets";
import { currentPath, renderApp, signInAs } from "../../test/utils";

const rowsOf = () => within(screen.getByRole("table")).getAllByRole("row").slice(1);

function open() {
  addAgentFixtures();
  signInAs("AGENT");
  return { ...renderApp("/agent/queue"), user: userEvent.setup() };
}

describe("Agent: Work queue", () => {
  it("chỉ liệt kê ticket có thể nhận và ticket giao cho mình; mỗi dòng có Assignment và link tới chi tiết", async () => {
    open();
    await screen.findByRole("table");
    const rows = rowsOf();
    // Mặc định Updated: Newest: 202 (mình, 12:00) → 201 (11:00) → 204 (04/12 11:00) → 102 (04/12 09:00, ứng viên của dữ liệu mẫu).
    const subjects = rows.map((row) => within(row).getAllByRole("cell")[1]!.textContent);
    expect(subjects).toEqual(["Mine in progress", "Không in được hóa đơn", "Candidate low", "Report totals are wrong"]);
    expect(screen.queryByText("Other agent ticket")).not.toBeInTheDocument();
    expect(screen.queryByText("Cannot export invoices")).not.toBeInTheDocument(); // PENDING_REVIEW
    expect(within(rows[0]!).getByText("Assigned to me")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Available to claim")).toBeInTheDocument();
    expect(within(within(rows[0]!).getByRole("link")).getByText("Mine in progress")).toBeInTheDocument();
    expect(within(rows[0]!).getByRole("link")).toHaveAttribute("href", "/agent/tickets/202");
    expect(within(rows[0]!).getByText("#202")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("In progress")).toBeInTheDocument();
  });

  it("Updated: ticket của mình hiện thời điểm UTC, ticket chưa nhận hiện — như mẫu", async () => {
    open();
    await screen.findByRole("table");
    const [mine, candidate] = rowsOf();
    expect(within(mine!).getByText("05/12/2026 12:00")).toBeInTheDocument();
    expect(within(candidate!).queryByText(/\d\d\/\d\d\/2026/)).not.toBeInTheDocument();
  });

  it("không gửi agentId; mặc định sort updatedAt:desc; lọc gửi đúng tham số API hỗ trợ", async () => {
    const urls: URL[] = [];
    server.use(http.get("*/api/v1/tickets", ({ request }) => ((urls.push(new URL(request.url)), undefined))));
    const { user } = open();
    await screen.findByRole("table");
    expect(urls[0]!.searchParams.get("sort")).toBe("updatedAt:desc");
    expect(urls[0]!.searchParams.has("agentId")).toBe(false);
    expect(urls[0]!.searchParams.has("relation")).toBe(false);
    await user.selectOptions(screen.getByLabelText("Filter by priority"), "Low");
    await waitFor(() => expect(urls.at(-1)!.searchParams.get("priority")).toBe("LOW"));
    await waitFor(() => expect(rowsOf().map((row) => within(row).getAllByRole("cell")[1]!.textContent)).toEqual(["Candidate low"]));
    await user.selectOptions(screen.getByLabelText("Sort tickets"), "Created: Newest");
    await waitFor(() => expect(urls.at(-1)!.searchParams.get("sort")).toBe("createdAt:desc"));
    expect(within(screen.getByLabelText("Sort tickets")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Updated: Newest", "Created: Newest"]);
  });

  it("tìm kiếm theo tiêu đề, không khớp thì báo và Clear filters trả lại danh sách", async () => {
    const { user } = open();
    await screen.findByRole("table");
    await user.type(screen.getByLabelText("Search by subject"), "zzz-no-match");
    expect(await screen.findByText("No matching tickets in your queue.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(rowsOf()).toHaveLength(4);
  });

  it("hàng đợi rỗng: thông điệp riêng, không có bảng", async () => {
    store.tickets = [];
    signInAs("AGENT");
    renderApp("/agent/queue");
    expect(await screen.findByText(/Your queue is empty/)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("lỗi 500: có Try again; thử lại thành công", async () => {
    let fail = true;
    server.use(http.get("*/api/v1/tickets", () => (fail ? HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 }) : undefined)));
    const { user } = open();
    expect(await screen.findByText(/couldn't be loaded/)).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("phân trang 20 dòng", async () => {
    addAgentFixtures();
    for (let i = 0; i < 25; i++) store.tickets.push({ ...store.tickets.find((t) => t.id === "201")!, id: String(300 + i), subject: `Extra ${i}`, updatedAt: `2026-12-03T10:${String(i).padStart(2, "0")}:00.000Z` });
    signInAs("AGENT");
    renderApp("/agent/queue");
    const user = userEvent.setup();
    await screen.findByRole("table");
    expect(rowsOf()).toHaveLength(20);
    expect(screen.getByText(/Showing 1–20 of 29 · Page 1 of 2/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(rowsOf()).toHaveLength(9));
  });

  it("khung bảng cuộn được bằng bàn phím (focus được)", async () => {
    open();
    const region = await screen.findByRole("region", { name: "Work queue table" });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region).toHaveClass("overflow-x-auto");
  });

  it("phiên hết hiệu lực (401): về Sign in với ?expired=1", async () => {
    server.use(http.get("*/api/v1/tickets", () => HttpResponse.json(errorBody("INVALID_TOKEN", "x"), { status: 401 })));
    const { router } = open();
    await waitFor(() => expect(currentPath(router)).toBe("/login?expired=1"));
  });
});

describe("Agent: quyền vào route", () => {
  it("Admin và Customer vào /agent/* bị đưa về trang chủ vai trò của mình", async () => {
    signInAs("ADMIN");
    const admin = renderApp("/agent/queue");
    await waitFor(() => expect(currentPath(admin.router)).toBe("/admin"));
    admin.unmount();
    signInAs("CUSTOMER");
    const customer = renderApp("/agent/claims");
    await waitFor(() => expect(currentPath(customer.router)).toBe("/customer/requests"));
  });

  it("dữ liệu theo tài khoản bị xóa khi đăng xuất", async () => {
    const { queryClient } = open();
    await screen.findByRole("table");
    expect(queryClient.getQueryCache().getAll().length).toBeGreaterThan(0);
    const { session } = await import("../../session/session");
    session.clear("signed-out");
    await waitFor(() => expect(queryClient.getQueryCache().getAll()).toHaveLength(0));
  });
});
