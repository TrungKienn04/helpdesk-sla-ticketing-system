import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { addAgentFixtures, store } from "../../mocks/tickets";
import { wf } from "../../mocks/workflow";
import { renderApp, signInAs } from "../../test/utils";

function resolvedTicket202() {
  addAgentFixtures();
  Object.assign(store.tickets.find((t) => t.id === "202")!, { requesterId: "11", intakeStatus: "ACCEPTED", processingStatus: "RESOLVED" });
}
const message = (id: string, body: string) => ({ id, ticketId: "202", body, visibility: "PUBLIC" as const, createdAt: "2026-12-06T10:00:00.000Z", author: { fullName: "Agent demo A", role: "AGENT" as const }, authorId: "12" });
const event = (id: string, eventType: string, relatedMessageId?: string) => ({ id, ticketId: "202", eventType, visibility: "CUSTOMER_VISIBLE" as const, createdAt: "2026-12-06T10:00:00.000Z", ...(relatedMessageId ? { relatedMessageId } : {}) });

describe("Resolution summary: lấy theo relatedMessageId của TICKET_RESOLVED", () => {
  it("Customer thấy đúng tin được event tham chiếu, không phải tin mới nhất", async () => {
    resolvedTicket202();
    wf.messages.push(message("501", "Tóm tắt xử lý đúng"), message("502", "Tin nhắn mới hơn, không phải summary"));
    wf.events.push(event("1", "TICKET_RESOLVED", "501"));
    signInAs("CUSTOMER");
    renderApp("/customer/requests/202");
    expect(await screen.findByRole("heading", { name: "Resolution summary" })).toBeInTheDocument();
    const section = screen.getByRole("heading", { name: "Resolution summary" }).closest("section")!;
    expect(section).toHaveTextContent("Tóm tắt xử lý đúng");
    expect(section).not.toHaveTextContent("Tin nhắn mới hơn");
  });

  it("không hiển thị khi event không có relatedMessageId", async () => {
    resolvedTicket202();
    wf.messages.push(message("501", "Tin nhắn cuối"));
    wf.events.push(event("1", "TICKET_RESOLVED"));
    signInAs("CUSTOMER");
    renderApp("/customer/requests/202");
    expect(await screen.findByRole("tab", { name: /^History/ })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Resolution summary" })).not.toBeInTheDocument();
  });

  it("tab History hiện số lấy từ pagination.total", async () => {
    resolvedTicket202();
    wf.events.push(event("1", "TICKET_CREATED"), event("2", "INTAKE_ACCEPTED"), event("3", "TICKET_RESOLVED"));
    signInAs("CUSTOMER");
    renderApp("/customer/requests/202");
    expect(await screen.findByRole("tab", { name: "History 3" })).toBeInTheDocument();
  });
});
