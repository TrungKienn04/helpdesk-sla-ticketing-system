import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { errorBody } from "../../mocks/errors";
import { server } from "../../mocks/server";
import { store } from "../../mocks/tickets";
import { renderApp, signInAs } from "../../test/utils";

const report = (over: object = {}) => ({
  total: 5,
  byIntakeStatus: { PENDING_REVIEW: 1, ACCEPTED: 3, REJECTED: 1 },
  byProcessingStatus: { OPEN: 1, IN_PROGRESS: 0, WAITING_FOR_CUSTOMER: 0, RESOLVED: 1, CLOSED: 1 },
  ...over,
});
const sla = {
  byType: { FIRST_RESPONSE: { met: 2, breachedCompleted: 0, breachedIncomplete: 0 }, RESOLUTION: { met: 1, breachedCompleted: 1, breachedIncomplete: 0 } },
};
const useReports = (tickets: object, slaBody: object = sla) =>
  server.use(
    http.get("*/api/v1/reports/tickets", () => HttpResponse.json({ data: tickets })),
    http.get("*/api/v1/reports/sla", () => HttpResponse.json({ data: slaBody })),
  );

describe("Admin: Overview & reports (GET /reports/tickets, /reports/sla)", () => {
  it("không còn placeholder; gọi đúng hai endpoint không kèm query", async () => {
    const urls: string[] = [];
    server.events.on("request:start", ({ request }) => void urls.push(request.url));
    signInAs("ADMIN");
    renderApp("/admin");
    expect(await screen.findByRole("heading", { level: 1, name: "Overview & reports" })).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "SLA report" })).toBeInTheDocument();
    expect(screen.queryByText(/not implemented/i)).not.toBeInTheDocument();
    const calls = urls.filter((url) => new URL(url).pathname.includes("/reports/"));
    expect(calls.map((url) => new URL(url).pathname.split("/").pop()).sort()).toEqual(["sla", "tickets"]);
    for (const url of calls) expect(new URL(url).search).toBe("");
    server.events.removeAllListeners();
  });

  it("hiển thị đúng số trả về: ô tổng, donut Review status, danh sách Processing status, thẻ SLA", async () => {
    useReports(report());
    signInAs("ADMIN");
    renderApp("/admin");
    expect(await screen.findByRole("link", { name: "Total tickets: 5 tickets. Open list" })).toHaveAttribute("href", "/admin/tickets");
    expect(screen.getByRole("link", { name: "Pending review: 1 ticket. Open list" })).toHaveAttribute("href", "/admin/review");
    expect(screen.getByRole("link", { name: "Accepted: 3 tickets. Open list" })).toHaveAttribute("href", "/admin/tickets?intakeStatus=ACCEPTED");
    expect(screen.getByRole("link", { name: "Ready to close: 1 ticket. Open list" })).toHaveAttribute("href", "/admin/ready-to-close");
    const chart = screen.getByRole("img", { name: "Review status: Pending review 1, Accepted 3, Rejected 1 (5 in total)" });
    expect(chart.querySelectorAll("circle[data-key]").length).toBe(3);
    expect(screen.getByText("Share of the 3 accepted tickets. Pending and rejected tickets have no processing status.")).toBeInTheDocument();
    expect(screen.getByLabelText("Closed: 1 of 3. Open list")).toHaveTextContent("33%");
    expect(screen.getByLabelText("Rejected: 1 of 5. Open list")).toHaveAttribute("href", "/admin/tickets?intakeStatus=REJECTED");
    const first = screen.getByRole("group", { name: /First response: Met 2 of 2/ });
    expect(within(first).getByText("All met")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /Resolution: Met 1 of 2.*completed late 1/ })).toBeInTheDocument();
  });

  it("SLA có đủ Met, breachedCompleted và breachedIncomplete khác 0: hiện đúng số BE trả, không tự tính lại", async () => {
    useReports(report(), {
      byType: { FIRST_RESPONSE: { met: 4, breachedCompleted: 2, breachedIncomplete: 1 }, RESOLUTION: { met: 1, breachedCompleted: 3, breachedIncomplete: 2 } },
    });
    signInAs("ADMIN");
    renderApp("/admin");
    const first = await screen.findByRole("group", { name: "First response: Met 4 of 7 with an outcome, completed late 2, overdue 1" });
    expect(within(first).getByText("Overdue, incomplete")).toBeInTheDocument();
    expect(within(first).getByText("Completed late")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Resolution: Met 1 of 6 with an outcome, completed late 3, overdue 2" })).toBeInTheDocument();
  });

  it("dữ liệu 0: không bịa số, hiện nhãn trống của từng phần", async () => {
    useReports(
      { total: 0, byIntakeStatus: { PENDING_REVIEW: 0, ACCEPTED: 0, REJECTED: 0 }, byProcessingStatus: { OPEN: 0, IN_PROGRESS: 0, WAITING_FOR_CUSTOMER: 0, RESOLVED: 0, CLOSED: 0 } },
      { byType: { FIRST_RESPONSE: { met: 0, breachedCompleted: 0, breachedIncomplete: 0 }, RESOLUTION: { met: 0, breachedCompleted: 0, breachedIncomplete: 0 } } },
    );
    signInAs("ADMIN");
    renderApp("/admin");
    expect(await screen.findByText(/No accepted tickets yet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Total tickets: 0 tickets. Open list" })).toBeInTheDocument();
    expect(screen.getAllByText("No outcome yet").length).toBe(2);
  });

  it("lỗi 500: banner và Try again; đang tải: hiện loading", async () => {
    let fail = true;
    server.use(http.get("*/api/v1/reports/sla", () => (fail ? HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 }) : HttpResponse.json({ data: sla }))));
    signInAs("ADMIN");
    renderApp("/admin");
    expect(await screen.findByRole("status")).toHaveTextContent("Loading the report");
    expect(await screen.findByText("Couldn't load the report.")).toBeInTheDocument();
    fail = false;
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "SLA report" })).toBeInTheDocument();
  });

  it("đích link lọc đúng: Accepted và processing gửi đúng query, số dòng khớp số đếm báo cáo", async () => {
    const urls: string[] = [];
    server.events.on("request:start", ({ request }) => void urls.push(request.url));
    signInAs("ADMIN");
    renderApp("/admin");
    const user = userEvent.setup();
    const accepted = store.tickets.filter((t) => t.intakeStatus === "ACCEPTED").length;
    await user.click(await screen.findByRole("link", { name: `Accepted: ${accepted} ${accepted === 1 ? "ticket" : "tickets"}. Open list` }));
    await screen.findByRole("heading", { level: 1, name: "All tickets" });
    expect(screen.getByRole("combobox", { name: "Filter by review status" })).toHaveValue("ACCEPTED");
    await screen.findByText(`${store.tickets.find((t) => t.intakeStatus === "ACCEPTED")!.subject}`);
    const last = new URL(urls.filter((url) => new URL(url).pathname.endsWith("/tickets")).at(-1)!).searchParams;
    expect(last.get("intakeStatus")).toBe("ACCEPTED");
    expect(screen.getAllByRole("row").length - 1).toBe(accepted);
    server.events.removeAllListeners();
  });

  it("danh sách Admin: tham số lạ trên URL bị bỏ qua", async () => {
    const urls: string[] = [];
    server.events.on("request:start", ({ request }) => void urls.push(request.url));
    signInAs("ADMIN");
    renderApp("/admin/tickets?intakeStatus=BOGUS&processingStatus=NOPE");
    await screen.findByRole("heading", { level: 1, name: "All tickets" });
    await screen.findAllByRole("row");
    const query = new URL(urls.filter((url) => new URL(url).pathname.endsWith("/tickets")).at(-1)!).searchParams;
    expect(query.has("intakeStatus")).toBe(false);
    expect(query.has("processingStatus")).toBe(false);
    server.events.removeAllListeners();
  });

  it("Agent không vào được /admin", async () => {
    signInAs("AGENT");
    renderApp("/admin");
    expect(await screen.findByRole("heading", { level: 1 })).not.toHaveTextContent("Overview & reports");
  });
});
