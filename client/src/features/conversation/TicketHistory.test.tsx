import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { errorBody } from "../../mocks/errors";
import { server } from "../../mocks/server";
import { addAgentFixtures, store } from "../../mocks/tickets";
import { wf } from "../../mocks/workflow";
import { renderApp, signInAs } from "../../test/utils";
import { eventLabel } from "./TicketHistory";

const panel = () => screen.getByRole("tabpanel");
const openHistory = async () => {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: /^History/ }));
  return user;
};
const ownTicket202 = () => {
  addAgentFixtures();
  Object.assign(store.tickets.find((t) => t.id === "202")!, { requesterId: "11" });
};
const eventsResponse = (data: object[]) => http.get("*/api/v1/tickets/202/events", () => HttpResponse.json({ data, pagination: { page: 1, pageSize: 20, total: data.length } }));

describe("History: tab trong card hội thoại (GET /tickets/:id/events)", () => {
  it("nhãn chỉ cho eventType đã biết; loại lạ dùng nhãn trung tính", () => {
    expect(eventLabel("INFO_REQUESTED")).toBe("More information requested");
    expect(eventLabel("SOMETHING_NEW")).toBe("Ticket updated");
  });

  it("Customer: có tab Messages và History, không có Internal notes; tab History ẩn ô soạn tin", async () => {
    ownTicket202();
    wf.events.push({ id: "1", ticketId: "202", eventType: "STATUS_CHANGED", visibility: "CUSTOMER_VISIBLE", createdAt: "2026-12-06T09:00:00.000Z", beforeStatus: "OPEN", afterStatus: "IN_PROGRESS" });
    signInAs("CUSTOMER");
    renderApp("/customer/requests/202");
    expect(await screen.findByRole("tab", { name: /Messages/ })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /Internal notes/ })).not.toBeInTheDocument();
    await openHistory();
    expect(await within(panel()).findByText("Status changed")).toBeInTheDocument();
    expect(within(panel()).getByText("Open → In progress")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Message|Public reply/)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /^History/ })).not.toBeInTheDocument();
  });

  it("Customer không thấy ghi chú nội bộ (STAFF_ONLY) từ mock đã lọc", async () => {
    ownTicket202();
    wf.events.push(
      { id: "1", ticketId: "202", eventType: "TICKET_CLOSED", visibility: "CUSTOMER_VISIBLE", createdAt: "2026-12-06T09:00:00.000Z", beforeStatus: "RESOLVED", afterStatus: "CLOSED" },
      { id: "2", ticketId: "202", eventType: "INTERNAL_NOTE_ADDED", visibility: "STAFF_ONLY", createdAt: "2026-12-06T09:01:00.000Z" },
    );
    signInAs("CUSTOMER");
    renderApp("/customer/requests/202");
    await openHistory();
    expect(await within(panel()).findByText("Closed")).toBeInTheDocument();
    expect(within(panel()).queryByText("Internal note added")).not.toBeInTheDocument();
  });

  it("Customer: ẩn thêm loại luôn staff-only theo mã BE, vẫn hiện SLA_PAUSED/SLA_RESUMED hợp lệ", async () => {
    ownTicket202();
    server.use(
      eventsResponse([
        { id: "1", eventType: "TICKET_ASSIGNED", createdAt: "2026-12-06T09:00:00.000Z" },
        { id: "4", eventType: "CLAIM_APPROVED", createdAt: "2026-12-06T09:00:00.000Z" },
        { id: "5", eventType: "CLAIM_CANCELLED", createdAt: "2026-12-06T09:00:00.000Z" },
        { id: "2", eventType: "SLA_BREACHED", createdAt: "2026-12-06T09:01:00.000Z" },
        { id: "3", eventType: "SLA_PAUSED", createdAt: "2026-12-06T09:02:00.000Z" },
      ]),
    );
    signInAs("CUSTOMER");
    renderApp("/customer/requests/202");
    await openHistory();
    expect(await within(panel()).findByText("SLA paused")).toBeInTheDocument();
    expect(within(panel()).queryByText("Assigned to an agent")).not.toBeInTheDocument();
    expect(within(panel()).queryByText("SLA breached")).not.toBeInTheDocument();
    expect(within(panel()).queryByText("Claim approved")).not.toBeInTheDocument();
    expect(within(panel()).queryByText("Claim cancelled")).not.toBeInTheDocument();
  });

  it("Admin: tab Public replies / Internal notes / History; thấy cả sự kiện nội bộ", async () => {
    addAgentFixtures();
    wf.events.push({ id: "1", ticketId: "201", eventType: "INTERNAL_NOTE_ADDED", visibility: "STAFF_ONLY", createdAt: "2026-12-06T09:01:00.000Z" });
    signInAs("ADMIN");
    renderApp("/admin/tickets/201");
    expect(await screen.findByRole("tab", { name: /Public replies/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Internal notes/ })).toBeInTheDocument();
    await openHistory();
    expect(await within(panel()).findByText("Internal note added")).toBeInTheDocument();
  });

  it("Agent phụ trách: có tab History", async () => {
    addAgentFixtures();
    const mine = store.tickets.find((t) => t.assignedAgentId === "12" && t.intakeStatus === "ACCEPTED");
    if (!mine) return;
    signInAs("AGENT");
    renderApp(`/agent/tickets/${mine.id}`);
    expect(await screen.findByRole("tab", { name: /^History/ })).toBeInTheDocument();
  });

  it("lỗi tải events: Try again trong tab, phần tin nhắn không hỏng", async () => {
    ownTicket202();
    server.use(http.get("*/api/v1/tickets/202/events", () => HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 })));
    signInAs("CUSTOMER");
    renderApp("/customer/requests/202");
    await openHistory();
    expect(await within(panel()).findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
  });

  it("danh sách rỗng", async () => {
    ownTicket202();
    signInAs("CUSTOMER");
    renderApp("/customer/requests/202");
    await openHistory();
    expect(await within(panel()).findByText("No history yet.")).toBeInTheDocument();
  });
});
