import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import type { Claim } from "../../api/types";
import { errorBody } from "../../mocks/errors";
import { server } from "../../mocks/server";
import { addAgentFixtures, store } from "../../mocks/tickets";
import { renderApp, signInAs } from "../../test/utils";

const claim = (id: string, ticketId: string, status: Claim["status"], over: Partial<Claim> = {}): Claim => ({
  id,
  ticketId,
  agentId: "12",
  status,
  requestedAt: `2026-12-05T10:${id.slice(-2)}:00.000Z`,
  reviewedAt: status === "PENDING" ? null : "2026-12-05T15:00:00.000Z",
  decisionReason: null,
  ...over,
});

function open(claims: Claim[] = []) {
  addAgentFixtures();
  store.claims.push(...claims);
  signInAs("AGENT");
  return { ...renderApp("/agent/claims"), user: userEvent.setup() };
}

const rowsOf = () => within(screen.getByRole("table")).getAllByRole("row").slice(1);
const SEEDED = () => [
  claim("301", "201", "PENDING"),
  claim("302", "202", "APPROVED", { decisionReason: "Phù hợp chuyên môn" }),
  claim("303", "204", "REJECTED", { decisionReason: "Đã giao cho nhân sự khác" }),
  claim("304", "203", "CANCELLED"),
  claim("305", "9007199254740993", "PENDING"),
];

describe("Agent: My claims", () => {
  it("liệt kê claim của mình, mới nhất trước; Ticket là #<id> dạng link, lý do tiếng Việt giữ nguyên", async () => {
    open(SEEDED());
    await screen.findByRole("table");
    const rows = rowsOf();
    expect(rows).toHaveLength(5);
    const first = within(rows[0]!).getAllByRole("cell");
    expect(within(first[0]!).getByRole("link")).toHaveTextContent("#9007199254740993");
    expect(within(first[0]!).getByRole("link")).toHaveAttribute("href", "/agent/tickets/9007199254740993");
    expect(within(first[1]!).getByText("Pending")).toBeInTheDocument();
    expect(first[3]).toHaveTextContent("—");
    expect(first[4]).toHaveTextContent("—");
    const rejected = rows.find((row) => within(row).queryByText("Rejected"))!;
    expect(within(rejected).getByText("Đã giao cho nhân sự khác")).toBeInTheDocument();
    expect(within(rejected).getByText("05/12/2026 15:00")).toBeInTheDocument();
    for (const label of ["Pending", "Approved", "Rejected", "Cancelled"]) expect(within(screen.getByRole("table")).getAllByText(label).length).toBeGreaterThan(0);
    // Không có tiêu đề ticket: API không trả và FE không gọi API phụ.
    expect(screen.queryByText("Mine in progress")).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Ticket" })).toBeInTheDocument();
  });

  it("chỉ hiện claim của chính Agent", async () => {
    open([...SEEDED(), claim("306", "201", "PENDING", { agentId: "99" })]);
    await screen.findByRole("table");
    expect(rowsOf()).toHaveLength(5);
  });

  it("lọc theo trạng thái gửi đúng status; đổi bộ lọc về trang 1", async () => {
    const urls: URL[] = [];
    server.use(http.get("*/api/v1/me/claim-requests", ({ request }) => ((urls.push(new URL(request.url)), undefined))));
    const { user } = open(SEEDED());
    await screen.findByRole("table");
    await user.selectOptions(screen.getByLabelText("Filter by claim status"), "Approved");
    await waitFor(() => expect(urls.at(-1)!.searchParams.get("status")).toBe("APPROVED"));
    await waitFor(() => expect(rowsOf()).toHaveLength(1));
    expect(within(screen.getByLabelText("Filter by claim status")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Claim status: All", "Pending", "Approved", "Rejected", "Cancelled"]);
  });

  it("lọc theo ticket ID: chỉ nhận chữ số, gửi ID dạng chuỗi nguyên vẹn (không qua Number)", async () => {
    const urls: URL[] = [];
    server.use(http.get("*/api/v1/me/claim-requests", ({ request }) => ((urls.push(new URL(request.url)), undefined))));
    const { user } = open(SEEDED());
    await screen.findByRole("table");
    const input = screen.getByLabelText("Filter by ticket ID");
    await user.type(input, "#9007199254740993x");
    expect(input).toHaveValue("9007199254740993");
    await waitFor(() => expect(urls.at(-1)!.searchParams.get("ticketId")).toBe("9007199254740993"));
    await waitFor(() => expect(rowsOf()).toHaveLength(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("ID không hợp lệ (0, số 0 đứng đầu, vượt BIGINT UNSIGNED): báo tại ô, không gửi request, danh sách giữ nguyên", async () => {
    const urls: URL[] = [];
    server.use(http.get("*/api/v1/me/claim-requests", ({ request }) => ((urls.push(new URL(request.url)), undefined))));
    open(SEEDED());
    await screen.findByRole("table");
    const before = urls.length;
    const input = screen.getByLabelText("Filter by ticket ID");
    for (const value of ["0", "0201", "18446744073709551616", "123456789012345678901"]) {
      fireEvent.change(input, { target: { value } });
      expect(await screen.findByRole("alert")).toHaveTextContent(/digits only, no leading zeros/);
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(input).toHaveAttribute("aria-describedby", "claims-id-error");
      await new Promise((resolve) => setTimeout(resolve, 380));
    }
    expect(urls.length).toBe(before);
    expect(rowsOf()).toHaveLength(5);
    // Sửa về ID hợp lệ lớn nhất: được gửi.
    fireEvent.change(input, { target: { value: "18446744073709551615" } });
    await waitFor(() => expect(urls.at(-1)!.searchParams.get("ticketId")).toBe("18446744073709551615"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("không có claim: thông điệp riêng và link tới Work queue; có lọc mà không khớp thì Clear filters", async () => {
    const { user } = open();
    expect(await screen.findByText(/haven't requested any tickets yet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Work queue" })).toHaveAttribute("href", "/agent/queue");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Filter by claim status"), "Rejected");
    expect(await screen.findByText("No claims match the selected filters.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(await screen.findByText(/haven't requested any tickets yet/)).toBeInTheDocument();
  });

  it("lỗi 500: có Try again; thử lại thành công", async () => {
    let fail = true;
    server.use(http.get("*/api/v1/me/claim-requests", () => (fail ? HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 }) : undefined)));
    const { user } = open(SEEDED());
    expect(await screen.findByText(/couldn't be loaded/)).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("phân trang 20 dòng; khung bảng focus được để cuộn bằng phím", async () => {
    const many = Array.from({ length: 25 }, (_, i) => claim(`4${String(i).padStart(2, "0")}`, String(500 + i), "PENDING"));
    const { user } = open(many);
    await screen.findByRole("table");
    expect(rowsOf()).toHaveLength(20);
    expect(screen.getByText(/Showing 1–20 of 25 · Page 1 of 2/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Claims table" })).toHaveAttribute("tabindex", "0");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(rowsOf()).toHaveLength(5));
  });

  it("bấm #<id> mở chi tiết ticket; không có nút hủy claim", async () => {
    const { user, router } = open(SEEDED());
    await screen.findByRole("table");
    expect(screen.queryByRole("button", { name: /cancel|withdraw/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "#202" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Mine in progress" })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/agent/tickets/202");
  });
});
