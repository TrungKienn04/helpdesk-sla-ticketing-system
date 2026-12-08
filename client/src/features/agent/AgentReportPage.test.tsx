import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { errorBody } from "../../mocks/errors";
import { server } from "../../mocks/server";
import { addAgentFixtures } from "../../mocks/tickets";
import { renderApp, signInAs } from "../../test/utils";

const ticketReport = (over: object = {}) => ({
  total: 4,
  byIntakeStatus: { PENDING_REVIEW: 0, ACCEPTED: 4, REJECTED: 0 },
  byProcessingStatus: { OPEN: 1, IN_PROGRESS: 1, WAITING_FOR_CUSTOMER: 1, RESOLVED: 1, CLOSED: 0 },
  ...over,
});
const slaReport = (over: object = {}) => ({
  byType: { FIRST_RESPONSE: { met: 3, breachedCompleted: 1, breachedIncomplete: 0 }, RESOLUTION: { met: 1, breachedCompleted: 0, breachedIncomplete: 2 } },
  ...over,
});
const useReports = (tickets: object, sla: object) =>
  server.use(
    http.get("*/api/v1/reports/tickets", () => HttpResponse.json({ data: tickets })),
    http.get("*/api/v1/reports/sla", () => HttpResponse.json({ data: sla })),
  );

describe("Agent: My report (GET /reports/tickets, /reports/sla)", () => {
  it("mock theo phạm vi Agent: không gửi query, hiện 4 ô tổng và danh sách trạng thái", async () => {
    addAgentFixtures();
    const urls: string[] = [];
    server.events.on("request:start", ({ request }) => void urls.push(request.url));
    signInAs("AGENT");
    renderApp("/agent/report");
    expect(await screen.findByRole("heading", { level: 1, name: "My report" })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "In progress: 1. Open list" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Assigned tickets: 1. Open list" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "SLA report" })).toBeInTheDocument();
    const calls = urls.filter((url) => new URL(url).pathname.includes("/reports/"));
    expect(calls.length).toBe(2);
    for (const url of calls) expect(new URL(url).search).toBe("");
    server.events.removeAllListeners();
    expect(screen.queryByText(/not implemented/i)).not.toBeInTheDocument();
  });

  it("có dữ liệu: tỷ lệ theo ticket đã nhận, thẻ SLA hiện Met x/n và các dòng chi tiết", async () => {
    useReports(ticketReport(), slaReport());
    signInAs("AGENT");
    renderApp("/agent/report");
    const list = await screen.findByRole("list");
    expect(within(list).getByLabelText("Open: 1 of 4. Open list")).toHaveTextContent("25%");
    expect(within(list).getByLabelText("Closed: 0 of 4. Open list")).toHaveTextContent("0%");
    expect(screen.getByText("Share of your 4 assigned tickets.")).toBeInTheDocument();
    const first = screen.getByRole("group", { name: /First response: Met 3 of 4/ });
    expect(within(first).getByText("3/4")).toBeInTheDocument();
    expect(within(first).getByText("75% of tickets with an outcome")).toBeInTheDocument();
    const resolution = screen.getByRole("group", { name: /Resolution: Met 1 of 3/ });
    expect(within(resolution).getByText("Overdue, incomplete")).toBeInTheDocument();
  });

  it("SLA đều đạt: nhãn All met, không liệt kê dòng chi tiết; chưa có kết quả: No outcome yet", async () => {
    useReports(ticketReport(), slaReport({ byType: { FIRST_RESPONSE: { met: 2, breachedCompleted: 0, breachedIncomplete: 0 }, RESOLUTION: { met: 0, breachedCompleted: 0, breachedIncomplete: 0 } } }));
    signInAs("AGENT");
    renderApp("/agent/report");
    const first = await screen.findByRole("group", { name: /First response: Met 2 of 2/ });
    expect(within(first).getByText("All met")).toBeInTheDocument();
    expect(within(first).queryByText("Completed late")).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Resolution: no outcome yet" })).toBeInTheDocument();
  });

  it("dữ liệu 0 (Agent chưa được giao ticket): ô tổng bằng 0 và trạng thái rỗng, có nút tới queue", async () => {
    signInAs("AGENT");
    renderApp("/agent/report");
    expect(await screen.findByText("No tickets assigned to you yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Assigned tickets: 0. Open list" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open my queue" })).toHaveAttribute("href", "/agent/queue");
    expect(screen.queryByRole("region", { name: "SLA report" })).not.toBeInTheDocument();
  });

  it("lỗi 500: banner lỗi và Try again tải lại thành công", async () => {
    let fail = true;
    server.use(http.get("*/api/v1/reports/tickets", () => (fail ? HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 }) : HttpResponse.json({ data: ticketReport() }))));
    signInAs("AGENT");
    renderApp("/agent/report");
    expect(await screen.findByText("Couldn't load your report.")).toBeInTheDocument();
    fail = false;
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Assigned tickets: 4. Open list" })).toBeInTheDocument();
  });

  it("đang tải: hiện trạng thái loading", async () => {
    signInAs("AGENT");
    renderApp("/agent/report");
    expect(await screen.findByRole("status")).toHaveTextContent("Loading your report");
  });

  it("donut: có mô tả văn bản đầy đủ, chỉ vẽ cung cho nhóm > 0, chú giải liệt kê cả nhóm bằng 0", async () => {
    useReports(ticketReport({ byProcessingStatus: { OPEN: 2, IN_PROGRESS: 2, WAITING_FOR_CUSTOMER: 0, RESOLVED: 0, CLOSED: 0 } }), slaReport());
    signInAs("AGENT");
    renderApp("/agent/report");
    const chart = await screen.findByRole("img", { name: "Processing status: Open 2, In progress 2, Waiting for customer 0, Resolved 0, Closed 0 (4 in total)" });
    expect(chart.querySelectorAll("circle[data-key]").length).toBe(2);
    expect(screen.getByLabelText("Waiting for customer: 0 of 4. Open list")).toHaveTextContent("0%");
  });

  it("ô tổng và dòng trạng thái dẫn tới Work queue với đúng bộ lọc (relation=ASSIGNED_TO_ME)", async () => {
    useReports(ticketReport(), slaReport());
    signInAs("AGENT");
    renderApp("/agent/report");
    expect(await screen.findByRole("link", { name: "Assigned tickets: 4. Open list" })).toHaveAttribute("href", "/agent/queue?relation=ASSIGNED_TO_ME");
    expect(screen.getByRole("link", { name: "In progress: 1. Open list" })).toHaveAttribute("href", "/agent/queue?processing=IN_PROGRESS&relation=ASSIGNED_TO_ME");
    expect(screen.getByRole("link", { name: "Waiting for customer: 1. Open list" })).toHaveAttribute("href", "/agent/queue?processing=WAITING_FOR_CUSTOMER&relation=ASSIGNED_TO_ME");
    expect(screen.getByRole("link", { name: "Resolved: 1. Open list" })).toHaveAttribute("href", "/agent/queue?processing=RESOLVED&relation=ASSIGNED_TO_ME");
    expect(screen.getByLabelText("Open: 1 of 4. Open list")).toHaveAttribute("href", "/agent/queue?processing=OPEN&relation=ASSIGNED_TO_ME");
  });

  it("đích queue lọc đúng: số dòng khớp số đếm trong báo cáo, không lẫn ticket ứng viên", async () => {
    addAgentFixtures();
    const urls: string[] = [];
    server.events.on("request:start", ({ request }) => void urls.push(request.url));
    signInAs("AGENT");
    renderApp("/agent/report");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("link", { name: "Open: 0 of 1. Open list" }));
    expect(await screen.findByText("Showing only tickets assigned to you.")).toBeInTheDocument();
    expect(await screen.findByText(/No matching tickets|No tickets/)).toBeInTheDocument();
    expect(screen.queryByText("Candidate low")).not.toBeInTheDocument();
    const listCall = urls.filter((url) => new URL(url).pathname.endsWith("/tickets")).at(-1)!;
    const query = new URL(listCall).searchParams;
    expect(query.get("processingStatus")).toBe("OPEN");
    expect(query.get("relation")).toBe("ASSIGNED_TO_ME");
    await user.click(screen.getByRole("link", { name: "Work queue" }));
    server.events.removeAllListeners();
  });

  it("queue: tham số lạ trên URL bị bỏ qua, không gửi lên API", async () => {
    addAgentFixtures();
    const urls: string[] = [];
    server.events.on("request:start", ({ request }) => void urls.push(request.url));
    signInAs("AGENT");
    renderApp("/agent/queue?processing=BOGUS&relation=CANDIDATE");
    await screen.findByRole("heading", { level: 1, name: "Work queue" });
    await screen.findAllByText("Candidate low");
    const query = new URL(urls.filter((url) => new URL(url).pathname.endsWith("/tickets")).at(-1)!).searchParams;
    expect(query.has("processingStatus")).toBe(false);
    expect(query.has("relation")).toBe(false);
    server.events.removeAllListeners();
  });

  it("Customer không vào được /agent/report (route theo vai trò)", async () => {
    signInAs("CUSTOMER");
    renderApp("/agent/report");
    expect(await screen.findByRole("heading", { level: 1 })).not.toHaveTextContent("My report");
  });
});
