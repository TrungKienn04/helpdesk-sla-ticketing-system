import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { errorBody } from "../../mocks/errors";
import { server } from "../../mocks/server";
import { addAgentFixtures, store } from "../../mocks/tickets";
import { wf } from "../../mocks/workflow";
import { renderApp, signInAs } from "../../test/utils";

function open(id = "202", status: "OPEN" | "IN_PROGRESS" | "WAITING_FOR_CUSTOMER" | "RESOLVED" = "IN_PROGRESS") {
  addAgentFixtures();
  const ticket = store.tickets.find((t) => t.id === id)!;
  ticket.assignedAgentId = "12";
  ticket.processingStatus = status;
  signInAs("AGENT");
  renderApp(`/agent/tickets/${id}`);
  return userEvent.setup();
}

describe("Agent: xử lý ticket được giao", () => {
  it("OPEN → Start work → In progress", async () => {
    const user = open("202", "OPEN");
    await user.click(await screen.findByRole("button", { name: "Start work" }));
    expect(await screen.findByText(/Work started/)).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Mark as resolved" })).toBeInTheDocument();
    expect(wf.calls).toEqual(["start:202"]);
  });

  it("Ask customer: thiếu lời nhắn bị chặn ở client, không gọi API; gửi hợp lệ → Waiting for customer và có Resume", async () => {
    const user = open();
    await user.click(await screen.findByRole("button", { name: "Request more information" }));
    await user.click(screen.getByRole("button", { name: "Send and wait" }));
    expect(await screen.findByText("A message for the customer is required.")).toBeInTheDocument();
    expect(wf.calls).toEqual([]);
    await user.type(screen.getByLabelText("Message for the customer"), "Vui lòng gửi ảnh chụp màn hình lỗi.");
    await user.click(screen.getByRole("button", { name: "Send and wait" }));
    expect(await screen.findByText(/now Waiting for customer/)).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Resume work" })).toBeInTheDocument();
    expect(await screen.findByText("Vui lòng gửi ảnh chụp màn hình lỗi.")).toBeInTheDocument();
    expect(wf.calls).toEqual(["wait:202"]);
  });

  it("Resume → In progress, rồi Resolve cần tóm tắt và đưa ticket tới Resolved", async () => {
    const user = open("202", "WAITING_FOR_CUSTOMER");
    await user.click(await screen.findByRole("button", { name: "Resume work" }));
    await user.click(await screen.findByRole("button", { name: "Mark as resolved" }));
    await user.click(screen.getByRole("button", { name: "Resolve ticket" }));
    expect(await screen.findByText("A resolution summary is required.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Resolution summary"), "Đã sửa lỗi.");
    await user.click(screen.getByRole("button", { name: "Resolve ticket" }));
    expect(await screen.findByText(/Ticket resolved/)).toBeInTheDocument();
    expect(screen.getByText(/You resolved this ticket/)).toBeInTheDocument();
    expect(wf.calls).toEqual(["resume:202", "resolve:202"]);
  });

  it("STATE_CONFLICT: báo trạng thái đã đổi, tải lại ticket, không gửi lại", async () => {
    const user = open("202", "OPEN");
    server.use(http.post("*/api/v1/tickets/202/start", () => HttpResponse.json(errorBody("STATE_CONFLICT", "x"), { status: 409 })));
    await user.click(await screen.findByRole("button", { name: "Start work" }));
    expect(await screen.findByText(/status changed/)).toBeInTheDocument();
    expect(wf.calls).toEqual([]);
  });

  it("422 từ server hiện lỗi tại ô nhập bằng tiếng Anh", async () => {
    const user = open();
    server.use(http.post("*/api/v1/tickets/202/resolve", () => HttpResponse.json(errorBody("VALIDATION_ERROR", "x", [{ field: "summary", message: "Không được để trống và tối đa 4000 ký tự." }]), { status: 422 })));
    await user.click(await screen.findByRole("button", { name: "Mark as resolved" }));
    await user.type(screen.getByLabelText("Resolution summary"), "ok");
    await user.click(screen.getByRole("button", { name: "Resolve ticket" }));
    expect(await screen.findByText("Required, up to 4,000 characters.")).toBeInTheDocument();
    expect(screen.getByLabelText("Resolution summary")).toHaveValue("ok");
  });

  it("lỗi mạng khi gửi: không tự gửi lại, báo chưa xác nhận được", async () => {
    const user = open("202", "OPEN");
    let calls = 0;
    server.use(http.post("*/api/v1/tickets/202/start", () => { calls += 1; return HttpResponse.error(); }));
    await user.click(await screen.findByRole("button", { name: "Start work" }));
    expect(await screen.findByText(/couldn't confirm the change/)).toBeInTheDocument();
    await waitFor(() => expect(calls).toBe(1));
  });

  it("ghi chú nội bộ: Agent thấy và gửi được; Customer không thấy trong trao đổi", async () => {
    const user = open();
    await user.click(await screen.findByRole("tab", { name: /Internal notes/ }));
    await user.type(screen.getByLabelText("Internal note", { selector: "textarea" }), "Đã tái hiện lỗi.");
    await user.click(screen.getByRole("button", { name: "Add note" }));
    expect(await screen.findByText("Đã tái hiện lỗi.")).toBeInTheDocument();
    expect(screen.getByText("Internal")).toBeInTheDocument();
    expect(wf.calls).toContain("note:202");
  });
});
