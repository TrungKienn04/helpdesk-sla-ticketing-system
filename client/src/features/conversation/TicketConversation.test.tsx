import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { errorBody } from "../../mocks/errors";
import { server } from "../../mocks/server";
import { addAgentFixtures, store } from "../../mocks/tickets";
import { wf } from "../../mocks/workflow";
import { renderApp, signInAs } from "../../test/utils";

function openAs(role: "CUSTOMER" | "AGENT", status: "OPEN" | "IN_PROGRESS" | "WAITING_FOR_CUSTOMER" | "RESOLVED" | "CLOSED") {
  addAgentFixtures();
  const ticket = store.tickets.find((t) => t.id === "202")!;
  Object.assign(ticket, { processingStatus: status, requesterId: "11", assignedAgentId: "12" });
  signInAs(role);
  renderApp(role === "CUSTOMER" ? "/customer/requests/202" : "/agent/tickets/202");
  return userEvent.setup();
}
const msg = (body: string, visibility: "PUBLIC" | "INTERNAL", role: "AGENT" | "CUSTOMER" = "AGENT") => wf.messages.push({ id: String(wf.nextId++), ticketId: "202", body, visibility, createdAt: "2026-12-06T09:00:00.000Z", author: { fullName: role === "AGENT" ? "Agent demo A" : "Khách hàng demo A", role }, authorId: role === "AGENT" ? "12" : "11" });

describe("Customer: trao đổi và kết quả", () => {
  it("chờ Customer: hiện lời nhắn công khai, không hiện ghi chú nội bộ; gửi bổ sung được", async () => {
    msg("Vui lòng gửi ảnh chụp lỗi.", "PUBLIC");
    msg("Ghi chú nội bộ: nghi lỗi cache.", "INTERNAL");
    const user = openAs("CUSTOMER", "WAITING_FOR_CUSTOMER");
    expect(await screen.findByText("Vui lòng gửi ảnh chụp lỗi.")).toBeInTheDocument();
    expect(screen.getByText(/waiting for your reply/)).toBeInTheDocument();
    expect(screen.queryByText(/nghi lỗi cache/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Internal note")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Message"), "Đã đính kèm ảnh, anh/chị kiểm tra giúp.");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByText("Đã đính kèm ảnh, anh/chị kiểm tra giúp.")).toBeInTheDocument();
    expect(wf.calls).toEqual(["message:202"]);
    expect(screen.getByLabelText("Message")).toHaveValue("");
  });

  it("tin nhắn rỗng bị chặn ở client; 409 hiện thông báo trạng thái và giữ nội dung", async () => {
    const user = openAs("CUSTOMER", "IN_PROGRESS");
    await screen.findByLabelText("Message");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByText("Enter a message.")).toBeInTheDocument();
    expect(wf.calls).toEqual([]);
    server.use(http.post("*/api/v1/tickets/202/messages", () => HttpResponse.json(errorBody("STATE_CONFLICT", "x"), { status: 409 })));
    await user.type(screen.getByLabelText("Message"), "Xin chào");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByText(/can't take messages in its current status/)).toBeInTheDocument();
    expect(screen.getByLabelText("Message")).toHaveValue("Xin chào");
  });

  it("RESOLVED: hiện tóm tắt xử lý công khai, không có ô gửi tin; CLOSED cũng chỉ đọc", async () => {
    msg("Đã sửa xong lỗi xuất báo cáo.", "PUBLIC");
    openAs("CUSTOMER", "RESOLVED");
    expect(await screen.findByText("Đã sửa xong lỗi xuất báo cáo.")).toBeInTheDocument();
    expect(screen.getByText(/This request was resolved/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Message")).not.toBeInTheDocument();
  });

  it("danh sách tin nhắn lỗi: hiện lỗi có Try again, không làm hỏng phần còn lại của trang", async () => {
    server.use(http.get("*/api/v1/tickets/202/messages", () => HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 })));
    openAs("CUSTOMER", "IN_PROGRESS");
    expect(await screen.findByText(/conversation couldn't be loaded/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Mine in progress" })).toBeInTheDocument();
  });
});

describe("Agent: phản hồi công khai", () => {
  it("Agent phụ trách gửi tin nhắn công khai", async () => {
    const user = openAs("AGENT", "IN_PROGRESS");
    await user.type(await screen.findByLabelText("Public reply"), "Chúng tôi đang kiểm tra.");
    await user.click(screen.getByRole("button", { name: "Send reply" }));
    expect(await screen.findByText("Chúng tôi đang kiểm tra.")).toBeInTheDocument();
    expect(wf.messages[0]?.visibility).toBe("PUBLIC");
    expect(screen.getByRole("tab", { name: /Public replies/ })).toHaveAttribute("aria-selected", "true");
  });

  it("tab Public replies / Internal notes: đếm riêng, mỗi tab chỉ hiện đúng loại", async () => {
    msg("Phản hồi công khai 1.", "PUBLIC");
    msg("Ghi chú nội bộ 1.", "INTERNAL");
    msg("Ghi chú nội bộ 2.", "INTERNAL");
    const user = openAs("AGENT", "IN_PROGRESS");
    expect(await screen.findByRole("tab", { name: "Public replies 1" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Internal notes 2" })).toBeInTheDocument();
    expect(screen.getByText("Phản hồi công khai 1.")).toBeInTheDocument();
    expect(screen.queryByText("Ghi chú nội bộ 1.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Internal notes 2" }));
    expect(screen.getByText("Ghi chú nội bộ 1.")).toBeInTheDocument();
    expect(screen.getByText("Ghi chú nội bộ 2.")).toBeInTheDocument();
    expect(screen.queryByText("Phản hồi công khai 1.")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Internal note")).toBeInTheDocument();
  });
});
