import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { errorBody } from "../../mocks/errors";
import { server } from "../../mocks/server";
import { addAgentFixtures, store } from "../../mocks/tickets";
import { wf } from "../../mocks/workflow";
import { currentPath, renderApp, signInAs } from "../../test/utils";

const note = (id: string, userId: string, over: Partial<(typeof wf.notifications)[number]> = {}) =>
  wf.notifications.push({ id, userId, eventType: "TICKET_CLOSED", title: "Request closed", body: "Your request #202 was closed.", ticketId: "202", readAt: null, createdAt: "2026-12-06T09:00:00.000Z", ...over });

describe("Thông báo trong ứng dụng", () => {
  it("Customer: chuông báo số chưa đọc, mở danh sách, bấm thông báo đánh dấu đã đọc và mở ticket", async () => {
    addAgentFixtures();
    Object.assign(store.tickets.find((t) => t.id === "202")!, { requesterId: "11" });
    note("801", "11");
    note("802", "11", { title: "Request accepted", readAt: "2026-12-05T09:00:00.000Z", ticketId: "104" });
    note("803", "99", { title: "Của người khác" });
    signInAs("CUSTOMER");
    const { router } = renderApp("/customer/requests");
    const user = userEvent.setup();
    const bell = await screen.findByRole("button", { name: "Notifications, 1 unread" });
    await user.click(bell);
    const region = await screen.findByRole("region", { name: "Notifications" });
    expect(await within(region).findByText("Request closed")).toBeInTheDocument();
    expect(within(region).getByText("Request accepted")).toBeInTheDocument();
    expect(within(region).queryByText("Của người khác")).not.toBeInTheDocument();
    await user.click(within(region).getByRole("button", { name: /Request closed/ }));
    expect(wf.calls).toEqual(["read:801"]);
    expect(currentPath(router)).toBe("/customer/requests/202");
    expect(await screen.findByRole("button", { name: "Notifications" })).toBeInTheDocument();
  });

  it("không có thông báo: hiện trạng thái rỗng và không có số chưa đọc", async () => {
    signInAs("ADMIN");
    renderApp("/admin/tickets");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Notifications" }));
    expect(await screen.findByText("You're all caught up.")).toBeInTheDocument();
  });

  it("Agent: thông báo phân công mở đúng route của Agent", async () => {
    addAgentFixtures();
    note("810", "12", { eventType: "TICKET_ASSIGNED", title: "Ticket assigned", body: "A ticket was assigned to you.", ticketId: "202" });
    signInAs("AGENT");
    const { router } = renderApp("/agent/queue");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    await user.click(await screen.findByRole("button", { name: /Ticket assigned/ }));
    expect(currentPath(router)).toBe("/agent/tickets/202");
  });

  it("lỗi tải danh sách: hiện lỗi và Try again; Escape đóng popover", async () => {
    server.use(http.get("*/api/v1/notifications", () => HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 })));
    signInAs("ADMIN");
    renderApp("/admin/tickets");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Notifications" }));
    expect(await screen.findByText(/couldn't be loaded/)).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Notifications" })).not.toBeInTheDocument();
  });
});

describe("Thông báo: nội dung BE và ticketId null", () => {
  it("hiện nguyên văn title/body tiếng Việt của INFO_REQUESTED và TICKET_CLOSED", async () => {
    note("811", "11", { eventType: "INFO_REQUESTED", title: "Yêu cầu hỗ trợ cần bổ sung thông tin", body: "Ticket #202 cần bạn bổ sung thông tin. Vui lòng xem lời nhắn trên ticket." });
    note("812", "11", { title: "Ticket đã đóng", body: "Ticket #202 đã được xử lý xong. Xem tóm tắt trong ticket." });
    signInAs("CUSTOMER");
    renderApp("/customer/requests");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Notifications/ }));
    const region = await screen.findByRole("region", { name: "Notifications" });
    expect(await within(region).findByText("Yêu cầu hỗ trợ cần bổ sung thông tin")).toBeInTheDocument();
    expect(within(region).getByText("Ticket #202 cần bạn bổ sung thông tin. Vui lòng xem lời nhắn trên ticket.")).toBeInTheDocument();
    expect(within(region).getByText("Ticket đã đóng")).toBeInTheDocument();
    expect(within(region).getByText("Ticket #202 đã được xử lý xong. Xem tóm tắt trong ticket.")).toBeInTheDocument();
  });

  it("ticketId null: vẫn hiện và đánh dấu đã đọc nhưng không điều hướng", async () => {
    note("821", "11", { title: "Thông báo chung", body: "Không gắn ticket.", ticketId: null });
    signInAs("CUSTOMER");
    const { router } = renderApp("/customer/requests");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Notifications/ }));
    await user.click(await screen.findByRole("button", { name: /Thông báo chung/ }));
    expect(currentPath(router)).toBe("/customer/requests");
    expect(wf.calls).toContain("read:821");
  });
});
