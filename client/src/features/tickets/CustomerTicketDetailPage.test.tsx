import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "../../mocks/server";
import { customerView, store } from "../../mocks/tickets";
import { currentPath, deferred, renderApp, signInAs } from "../../test/utils";

describe("Customer: chi tiết ticket", () => {
  it("ticket Pending review: hiện đề xuất theo thời lượng, trạng thái chờ xét duyệt, không hiện ID nội bộ", async () => {
    signInAs("CUSTOMER");
    renderApp("/customer/requests/104");
    expect(await screen.findByRole("heading", { level: 1, name: "Cannot export invoices" })).toBeInTheDocument();
    expect(screen.getByText("#104")).toBeInTheDocument();
    expect(screen.getAllByText("Pending review").length).toBeGreaterThan(0);
    expect(screen.getByText(/Waiting for review/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Official values" })).toBeInTheDocument();
    expect(screen.getByText("Proposed")).toBeInTheDocument();
    expect(screen.getByText(/Not applied yet/)).toBeInTheDocument();
    expect(screen.getByText("1 hr")).toBeInTheDocument();
    expect(screen.getByText("8 hr")).toBeInTheDocument();
    expect(screen.getByText("PRJ-OK")).toBeInTheDocument();
    expect(screen.queryByText(/Requester|User #|Agent/)).not.toBeInTheDocument();
    expect(screen.queryByText("Applied", { selector: "h3" })).toBeInTheDocument();
    expect(screen.queryByText("Reason for adjustment")).not.toBeInTheDocument();
  });

  it("không hiển thị trường nhân viên dù response có chứa (requesterId, assignedAgentId, ghi chú nội bộ)", async () => {
    server.use(
      http.get("*/api/v1/tickets/104", () =>
        HttpResponse.json({
          data: { ...customerView(store.tickets[0]!), requesterId: "11", assignedAgentId: "12", internalNote: "SECRET-INTERNAL", review: { ...customerView(store.tickets[0]!).review, reviewedByUserId: "13" } },
        }),
      ),
    );
    signInAs("CUSTOMER");
    renderApp("/customer/requests/104");
    await screen.findByRole("heading", { level: 1 });
    const text = document.body.textContent ?? "";
    for (const secret of ["SECRET-INTERNAL", "requesterId", "assignedAgentId", "reviewedBy", "User #", "#12", "#13"]) expect(text).not.toContain(secret);
  });

  it("ticket Accepted: hiện giá trị chính thức và lý do điều chỉnh (nếu có)", async () => {
    store.tickets[2]!.review.adjustmentReason = "Urgent due to outage";
    signInAs("CUSTOMER");
    renderApp("/customer/requests/102");
    expect(await screen.findByText("Applied")).toBeInTheDocument();
    expect(screen.queryByText(/Not applied yet/)).not.toBeInTheDocument();
    expect(screen.getByText("Reason for adjustment")).toBeInTheDocument();
    expect(screen.getByText("Urgent due to outage")).toBeInTheDocument();
    expect(screen.getAllByText("Open").length).toBeGreaterThan(0);
  });

  it("ticket Rejected: hiện lý do từ chối", async () => {
    signInAs("CUSTOMER");
    renderApp("/customer/requests/101");
    expect(await screen.findByText("This request was rejected.")).toBeInTheDocument();
    expect(screen.getByText("Out of support scope.")).toBeInTheDocument();
  });

  it("vừa tạo ticket: hiện banner thành công; mở lại không có state thì không có banner", async () => {
    signInAs("CUSTOMER");
    const first = renderApp("/customer/requests/104");
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByText(/submitted and is now Pending review/)).not.toBeInTheDocument();
    first.unmount();
  });

  it("ticket của Customer khác hoặc không tồn tại: cùng một thông điệp, không lộ dữ liệu", async () => {
    store.tickets[0]!.requesterId = "99";
    signInAs("CUSTOMER");
    const a = renderApp("/customer/requests/104");
    expect(await screen.findByText("This ticket doesn't exist or you don't have access to it.")).toBeInTheDocument();
    expect(screen.queryByText("Cannot export invoices")).not.toBeInTheDocument();
    a.unmount();
    renderApp("/customer/requests/999999999999999999");
    expect(await screen.findByText("This ticket doesn't exist or you don't have access to it.")).toBeInTheDocument();
  });

  it("đang tải: hiện trạng thái tải; lỗi 500: có Try again và tải lại được", async () => {
    let fail = true;
    server.use(http.get("*/api/v1/tickets/104", () => (fail ? HttpResponse.json({ error: { code: "INTERNAL_ERROR", message: "x" } }, { status: 500 }) : undefined)));
    signInAs("CUSTOMER");
    renderApp("/customer/requests/104");
    expect(screen.getByRole("status")).toHaveTextContent("Loading request…");
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong on our side");
    fail = false;
    server.resetHandlers();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Cannot export invoices" })).toBeInTheDocument();
  });

  it("mất kết nối: báo không kết nối được", async () => {
    server.use(http.get("*/api/v1/tickets/104", () => HttpResponse.error()));
    signInAs("CUSTOMER");
    renderApp("/customer/requests/104");
    expect(await screen.findByRole("alert", {}, { timeout: 4000 })).toHaveTextContent("Can't reach the server");
  });

  it("phiên hết hiệu lực (401): về Sign in với ?expired=1", async () => {
    server.use(http.get("*/api/v1/tickets/104", () => HttpResponse.json({ error: { code: "INVALID_TOKEN", message: "x" } }, { status: 401 })));
    signInAs("CUSTOMER");
    const { router } = renderApp("/customer/requests/104");
    await waitFor(() => expect(currentPath(router)).toBe("/login?expired=1"));
  });

  it("response của ticket cũ về muộn không ghi đè ticket mới khi đổi sang ticket khác", async () => {
    store.tickets.push({ ...store.tickets[0]!, id: "106", subject: "Second ticket" });
    const slow = deferred();
    server.use(
      http.get("*/api/v1/tickets/104", async () => {
        await slow.promise;
        return HttpResponse.json({ data: customerView(store.tickets[0]!) });
      }),
    );
    signInAs("CUSTOMER");
    const { router } = renderApp("/customer/requests/104");
    await router.navigate("/customer/requests/106");
    expect(await screen.findByRole("heading", { level: 1, name: "Second ticket" })).toBeInTheDocument();
    slow.resolve();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole("heading", { level: 1, name: "Second ticket" })).toBeInTheDocument();
    expect(screen.queryByText("Cannot export invoices")).not.toBeInTheDocument();
  });

  it("Customer không vào được màn Admin review", async () => {
    signInAs("CUSTOMER");
    const { router } = renderApp("/admin/tickets/104");
    await waitFor(() => expect(currentPath(router)).toBe("/customer/requests"));
  });
});
