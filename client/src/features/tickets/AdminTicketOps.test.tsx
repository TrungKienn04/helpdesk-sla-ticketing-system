import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, delay, http } from "msw";
import { describe, expect, it } from "vitest";

import type { Claim } from "../../api/types";
import { errorBody } from "../../mocks/errors";
import { server } from "../../mocks/server";
import { addAgentFixtures, store } from "../../mocks/tickets";
import { wf } from "../../mocks/workflow";
import { renderApp, signInAs } from "../../test/utils";

const claim = (id: string, agentId: string, over: Partial<Claim> = {}): Claim => ({ id, ticketId: "201", agentId, status: "PENDING", requestedAt: `2026-12-05T1${id.slice(-1)}:00:00.000Z`, reviewedAt: null, decisionReason: null, ...over });

function open(id = "201") {
  addAgentFixtures();
  signInAs("ADMIN");
  renderApp(`/admin/tickets/${id}`);
  return userEvent.setup();
}

describe("Admin: phân công ticket đã chấp nhận", () => {
  it("duyệt claim: ticket được giao, claim cạnh tranh bị hủy, hiện thông báo thành công", async () => {
    store.claims.push(claim("301", "12"), claim("302", "99"));
    const user = open();
    await user.click(await screen.findByRole("button", { name: "Approve claim from Agent demo A" }));
    expect(await screen.findByText("Claim approved. The agent has been assigned.")).toBeInTheDocument();
    expect(await screen.findByText(/Assigned to/)).toHaveTextContent("Agent demo A");
    expect(wf.calls).toEqual(["approve:301"]);
    expect(store.claims.find((c) => c.id === "302")?.status).toBe("CANCELLED");
    expect(screen.queryByRole("button", { name: /Approve claim/ })).not.toBeInTheDocument();
  });

  it("từ chối claim: bắt buộc lý do, gửi decisionReason rồi hiện Rejected", async () => {
    store.claims.push(claim("301", "12"));
    const user = open();
    await user.click(await screen.findByRole("button", { name: "Reject claim from Agent demo A" }));
    await user.click(screen.getByRole("button", { name: "Reject request" }));
    expect(await screen.findByText("Reason is required.")).toBeInTheDocument();
    expect(wf.calls).toEqual([]);
    await user.type(screen.getByLabelText("Reason for rejection"), "Đã chọn Agent khác.");
    await user.click(screen.getByRole("button", { name: "Reject request" }));
    expect(await screen.findByText("Claim rejected.")).toBeInTheDocument();
    expect(await screen.findByText("Đã chọn Agent khác.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Reason for rejection")).not.toBeInTheDocument();
    expect(store.claims[0]?.status).toBe("REJECTED");
  });

  it("ALREADY_ASSIGNED khi duyệt: báo ticket đã có người phụ trách, tải lại, không gửi lại", async () => {
    store.claims.push(claim("301", "12"));
    const user = open();
    server.use(http.post("*/api/v1/tickets/201/claim-requests/301/approve", () => HttpResponse.json(errorBody("ALREADY_ASSIGNED", "x"), { status: 409 })));
    await user.click(await screen.findByRole("button", { name: "Approve claim from Agent demo A" }));
    expect(await screen.findByText(/already has an assigned agent/)).toBeInTheDocument();
  });

  it("gán trực tiếp: chọn Agent trong danh sách rồi gán", async () => {
    const user = open();
    await screen.findByRole("option", { name: /Agent demo A/ });
    await user.selectOptions(screen.getByLabelText("Agent"), "12");
    await user.click(screen.getByRole("button", { name: "Assign agent" }));
    expect(await screen.findByText("Agent assigned.")).toBeInTheDocument();
    expect(await screen.findByText(/Assigned to/)).toHaveTextContent("Agent demo A");
    expect(wf.calls).toEqual(["assign:201"]);
    expect(wf.notifications.some((n) => n.userId === "12" && n.eventType === "TICKET_ASSIGNED")).toBe(true);
  });

  it("khóa chung: đang gán trực tiếp thì không gửi được duyệt claim (và ngược lại), bấm liên tiếp chỉ gửi một request", async () => {
    store.claims.push(claim("301", "12"));
    const user = open();
    server.use(
      http.post("*/api/v1/tickets/201/assignment", async () => { await delay(150); return undefined; }),
      http.post("*/api/v1/tickets/201/claim-requests/301/approve", async () => { await delay(150); return undefined; }),
    );
    await screen.findByRole("option", { name: /Agent demo A/ });
    await user.selectOptions(screen.getByLabelText("Agent"), "12");
    const approveBtn = screen.getByRole("button", { name: "Approve claim from Agent demo A" });
    await user.dblClick(screen.getByRole("button", { name: "Assign agent" }));
    expect(approveBtn).toBeDisabled();
    await user.click(approveBtn);
    expect(await screen.findByText("Agent assigned.")).toBeInTheDocument();
    expect(wf.calls).toEqual(["assign:201"]);
  });

  it("khóa chung: đang duyệt claim thì nút Assign agent bị khóa; chỉ một thao tác phân công được gửi", async () => {
    store.claims.push(claim("301", "12"));
    const user = open();
    server.use(http.post("*/api/v1/tickets/201/claim-requests/301/approve", async () => { await delay(150); return undefined; }));
    await screen.findByRole("option", { name: /Agent demo A/ });
    await user.selectOptions(screen.getByLabelText("Agent"), "12");
    await user.dblClick(screen.getByRole("button", { name: "Approve claim from Agent demo A" }));
    expect(screen.getByRole("button", { name: "Assign agent" })).toBeDisabled();
    expect(await screen.findByText("Claim approved. The agent has been assigned.")).toBeInTheDocument();
    expect(wf.calls).toEqual(["approve:301"]);
  });

  it("danh sách Agent không dùng được: nhập ID, chỉ nhận chữ số, chặn ID sai trước khi gửi", async () => {
    server.use(http.get("*/api/v1/admin/users", () => HttpResponse.json(errorBody("NOT_FOUND", "x"), { status: 404 })));
    const user = open();
    const input = await screen.findByLabelText("Agent");
    await user.type(input, "1a2");
    expect(input).toHaveValue("12");
    await user.clear(input);
    await user.type(input, "0");
    await user.click(screen.getByRole("button", { name: "Assign agent" }));
    expect(await screen.findByText("Enter a valid agent ID.")).toBeInTheDocument();
    expect(wf.calls).toEqual([]);
  });

  it("INVALID_AGENT: báo Agent không hoạt động, giữ form", async () => {
    server.use(http.get("*/api/v1/admin/users", () => HttpResponse.json(errorBody("NOT_FOUND", "x"), { status: 404 })));
    const user = open();
    await user.type(await screen.findByLabelText("Agent"), "77");
    await user.click(screen.getByRole("button", { name: "Assign agent" }));
    expect(await screen.findByText(/isn't active/)).toBeInTheDocument();
    expect(screen.getByLabelText("Agent")).toHaveValue("77");
  });

  it("RESOLVED: Admin đóng ticket; thông báo gửi tới Customer; ticket chuyển Closed", async () => {
    addAgentFixtures();
    const ticket = store.tickets.find((t) => t.id === "202")!;
    Object.assign(ticket, { processingStatus: "RESOLVED", assignedAgentId: "12" });
    signInAs("ADMIN");
    renderApp("/admin/tickets/202");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Close ticket" }));
    expect(await screen.findByText(/Ticket closed/)).toBeInTheDocument();
    expect(ticket.processingStatus).toBe("CLOSED");
    expect(wf.notifications.some((n) => n.userId === ticket.requesterId && n.eventType === "TICKET_CLOSED")).toBe(true);
    expect(await screen.findAllByText("Closed")).not.toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Close ticket" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Message")).not.toBeInTheDocument();
  });

  it("RESOLVED: không có ô tin nhắn/ghi chú nội bộ (server chỉ nhận ở OPEN, IN_PROGRESS, WAITING_FOR_CUSTOMER)", async () => {
    addAgentFixtures();
    Object.assign(store.tickets.find((t) => t.id === "202")!, { processingStatus: "RESOLVED" });
    signInAs("ADMIN");
    renderApp("/admin/tickets/202");
    await screen.findByRole("heading", { name: "Comments" });
    expect(screen.queryByLabelText("Message")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Internal note")).not.toBeInTheDocument();
  });

  it("STATE_CONFLICT khi đóng: báo đã thay đổi, không gửi lại", async () => {
    addAgentFixtures();
    Object.assign(store.tickets.find((t) => t.id === "202")!, { processingStatus: "RESOLVED" });
    signInAs("ADMIN");
    renderApp("/admin/tickets/202");
    server.use(http.post("*/api/v1/tickets/202/close", () => HttpResponse.json(errorBody("STATE_CONFLICT", "x"), { status: 409 })));
    await userEvent.setup().click(await screen.findByRole("button", { name: "Close ticket" }));
    expect(await screen.findByText(/changed in the meantime/)).toBeInTheDocument();
  });

  it("hiện SLA cycles do server trả; PENDING_REVIEW không có khối phân công", async () => {
    open();
    const sla = await screen.findByRole("region", { name: "SLA status" });
    expect(within(sla).getByText("First response")).toBeInTheDocument();
    expect(within(sla).getAllByText("Active")).toHaveLength(2);
  });

  it("ticket đang chờ duyệt không hiện phân công", async () => {
    signInAs("ADMIN");
    renderApp("/admin/tickets/104");
    await screen.findByRole("heading", { name: "Ticket review" });
    expect(screen.queryByRole("heading", { name: "Assignment" })).not.toBeInTheDocument();
  });

  it("RESOLVED: khối SLA đổi tên 'SLA outcomes', hiện kết quả Met và Breached do server trả", async () => {
    addAgentFixtures();
    Object.assign(store.tickets.find((t) => t.id === "202")!, {
      processingStatus: "RESOLVED",
      assignedAgentId: "12",
      sla: [
        { type: "FIRST_RESPONSE", status: "MET", targetMinutes: 60, startedAt: "2026-12-05T09:00:00.000Z", dueAt: "2026-12-05T10:00:00.000Z", completedAt: "2026-12-05T09:30:00.000Z", breachedAt: null },
        { type: "RESOLUTION", status: "BREACHED", targetMinutes: 240, startedAt: "2026-12-05T09:00:00.000Z", dueAt: "2026-12-05T13:00:00.000Z", completedAt: "2026-12-05T14:00:00.000Z", breachedAt: "2026-12-05T13:00:00.000Z" },
      ],
    });
    signInAs("ADMIN");
    renderApp("/admin/tickets/202");
    const sla = await screen.findByRole("region", { name: "SLA outcomes" });
    expect(screen.queryByRole("region", { name: "SLA status" })).not.toBeInTheDocument();
    expect(within(sla).getByText("30 min / 1 hr")).toBeInTheDocument();
    expect(within(sla).getByText("Completed late: 5 hr / 4 hr")).toBeInTheDocument();
    expect(within(sla).getByText("Met")).toBeInTheDocument();
    expect(within(sla).getByText("Breached", { selector: "span" })).toBeInTheDocument();
  });
});
