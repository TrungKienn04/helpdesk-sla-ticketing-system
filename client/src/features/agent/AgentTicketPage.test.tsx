import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, delay, http } from "msw";
import { describe, expect, it } from "vitest";

import { errorBody } from "../../mocks/errors";
import { server } from "../../mocks/server";
import { addAgentFixtures, store } from "../../mocks/tickets";
import { currentPath, renderApp, signInAs } from "../../test/utils";

async function open(id: string, state?: unknown) {
  addAgentFixtures();
  signInAs("AGENT");
  const view = renderApp(state ? ({ pathname: `/agent/tickets/${id}`, state } as unknown as string) : `/agent/tickets/${id}`);
  return { ...view, user: userEvent.setup() };
}

const requestButton = () => screen.getByRole("button", { name: /Request assignment|Requesting/ });
const claimUrl = (id: string) => `*/api/v1/tickets/${id}/claim-requests`;

describe("Agent: ticket có thể nhận (TicketCandidate)", () => {
  it("chỉ hiện trường API trả về: ID, trạng thái, Priority, tiêu đề, mô tả; không project, SLA hay ngày", async () => {
    await open("201");
    expect(await screen.findByRole("heading", { level: 1, name: "Không in được hóa đơn" })).toBeInTheDocument();
    expect(screen.getByText("#201")).toBeInTheDocument();
    expect(screen.getByText("Available to claim")).toBeInTheDocument();
    expect(screen.getByText("Open")).toBeInTheDocument();
    expect(screen.getByText("High")).toBeInTheDocument();
    expect(screen.getByText(/Máy in báo lỗi khi in hóa đơn\./)).toBeInTheDocument();
    for (const absent of ["Project", "Project code", "Handover date", "First response", "Resolution", "Service targets", /UTC/]) expect(screen.queryByText(absent)).not.toBeInTheDocument();
    expect(screen.queryByText("PRJ-OK")).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Request assignment" })).toBeInTheDocument();
  });

  it("claim: gửi đúng một request (bấm đúp), chỉ báo thành công sau 201, hiện Pending approval", async () => {
    server.use(http.post(claimUrl("201"), async () => { await delay(100); return undefined; }));
    const { user } = await open("201");
    await screen.findByRole("button", { name: "Request assignment" });
    const button = requestButton();
    await user.dblClick(button);
    expect(requestButton()).toBeDisabled();
    expect(await screen.findByText("Pending approval")).toBeInTheDocument();
    expect(screen.getByText("Assignment requested. An admin will review it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Request assignment/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View in My claims" })).toHaveAttribute("href", "/agent/claims");
    expect(store.claimCalls).toEqual(["201"]);
    expect(store.claims).toHaveLength(1);
  });

  it("đã có claim chờ khi mở trang: hiện Pending approval, không có nút gửi", async () => {
    addAgentFixtures();
    store.claims.push({ id: "300", ticketId: "201", agentId: "12", status: "PENDING", requestedAt: "2026-12-05T10:00:00.000Z", reviewedAt: null, decisionReason: null });
    signInAs("AGENT");
    renderApp("/agent/tickets/201");
    expect(await screen.findByText("Pending approval")).toBeInTheDocument();
    expect(screen.getByText("Claim already pending for this ticket.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Request assignment/ })).not.toBeInTheDocument();
  });

  it("chỉ claim PENDING của ticket này mới tính: claim đã bị từ chối không chặn gửi mới", async () => {
    addAgentFixtures();
    store.claims.push({ id: "300", ticketId: "201", agentId: "12", status: "REJECTED", requestedAt: "2026-12-05T10:00:00.000Z", reviewedAt: "2026-12-05T11:00:00.000Z", decisionReason: "Không phù hợp" });
    store.claims.push({ id: "301", ticketId: "204", agentId: "12", status: "PENDING", requestedAt: "2026-12-05T10:00:00.000Z", reviewedAt: null, decisionReason: null });
    store.nextClaimId = 302;
    signInAs("AGENT");
    renderApp("/agent/tickets/201");
    expect(await screen.findByRole("button", { name: "Request assignment" })).toBeInTheDocument();
  });

  it("CLAIM_ALREADY_PENDING: tải lại trạng thái, hiện Pending approval, không gửi lại", async () => {
    // Claim tồn tại phía server nhưng màn hình chưa biết (kiểm trạng thái trả rỗng lần đầu).
    let first = true;
    server.use(
      http.get("*/api/v1/me/claim-requests", () => {
        if (first) {
          first = false;
          return HttpResponse.json({ data: [], pagination: { page: 1, pageSize: 1, total: 0 } });
        }
        return undefined;
      }),
    );
    addAgentFixtures();
    store.claims.push({ id: "300", ticketId: "201", agentId: "12", status: "PENDING", requestedAt: "2026-12-05T10:00:00.000Z", reviewedAt: null, decisionReason: null });
    signInAs("AGENT");
    renderApp("/agent/tickets/201");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Request assignment" }));
    expect(await screen.findByText("Pending approval")).toBeInTheDocument();
    expect(store.claimCalls).toEqual(["201"]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each([
    ["ALREADY_ASSIGNED", "Ticket đã có người phụ trách."],
    ["STATE_CONFLICT", "Ticket không ở trạng thái có thể đăng ký nhận."],
  ])("%s: báo không còn nhận được, tải lại ticket và danh sách, không gửi lại", async (code, message) => {
    const { user } = await open("201");
    await screen.findByRole("button", { name: "Request assignment" });
    let posts = 0;
    let ticketLoads = 0;
    server.use(
      http.get("*/api/v1/tickets/201", () => ((ticketLoads++, undefined))),
      http.post(claimUrl("201"), () => {
        posts++;
        // Agent khác thắng: ticket đã có assignee trước khi request của mình tới.
        store.tickets.find((t) => t.id === "201")!.assignedAgentId = "99";
        return HttpResponse.json(errorBody(code, message), { status: 409 });
      }),
    );
    await user.click(requestButton());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This ticket was assigned or is no longer open for claims.");
    expect(within(alert).getByRole("link", { name: "Back to Work queue" })).toHaveAttribute("href", "/agent/queue");
    expect(screen.queryByRole("button", { name: /Request assignment/ })).not.toBeInTheDocument();
    await waitFor(() => expect(ticketLoads).toBeGreaterThan(0)); // đã tải lại ticket
    expect(posts).toBe(1);
  });

  it("lỗi mạng/500: không tự gửi lại, báo chưa xác nhận và kiểm lại My claims; claim đã ghi thì hiện Pending", async () => {
    let posts = 0;
    server.use(
      http.post(claimUrl("201"), () => {
        posts++;
        // Server đã ghi claim nhưng phản hồi lỗi: FE phải kiểm lại trạng thái thay vì gửi lại.
        store.claims.push({ id: "300", ticketId: "201", agentId: "12", status: "PENDING", requestedAt: "2026-12-06T08:00:00.000Z", reviewedAt: null, decisionReason: null });
        return HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 });
      }),
    );
    const { user } = await open("201");
    await user.click(await screen.findByRole("button", { name: "Request assignment" }));
    expect(await screen.findByText("Pending approval")).toBeInTheDocument();
    expect(posts).toBe(1);
  });

  it("lỗi 500 khi chưa có claim: báo chưa xác nhận, giữ nút, không tự gửi lại", async () => {
    let posts = 0;
    server.use(http.post(claimUrl("201"), () => ((posts++, HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 })))));
    const { user } = await open("201");
    await user.click(await screen.findByRole("button", { name: "Request assignment" }));
    expect(await screen.findByText("We couldn't confirm the request. Check My claims before trying again.")).toBeInTheDocument();
    expect(requestButton()).toBeEnabled();
    expect(posts).toBe(1);
  });

  it("403 (tài khoản không còn hoạt động): thông báo quyền, không đổi trạng thái", async () => {
    server.use(http.post(claimUrl("201"), () => HttpResponse.json(errorBody("FORBIDDEN", "Bạn không có quyền thực hiện thao tác này."), { status: 403 })));
    const { user } = await open("201");
    await user.click(await screen.findByRole("button", { name: "Request assignment" }));
    expect(await screen.findByText(/You can't request assignment right now/)).toBeInTheDocument();
    expect(requestButton()).toBeEnabled();
  });
});

describe("Agent: ticket giao cho mình", () => {
  it("hiện mô tả, project, mục tiêu; không có nút claim, có thao tác xử lý theo trạng thái", async () => {
    await open("202");
    expect(await screen.findByRole("heading", { level: 1, name: "Mine in progress" })).toBeInTheDocument();
    expect(screen.getByText("Assigned to me")).toBeInTheDocument();
    expect(screen.getByText("In progress")).toBeInTheDocument();
    expect(screen.getByText("PRJ-OK")).toBeInTheDocument();
    expect(screen.getByText("ERP rollout")).toBeInTheDocument();
    expect(screen.getByText("01/06/2026")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Service targets" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Request assignment/ })).not.toBeInTheDocument();
    for (const name of [/Start work/, /Resume work/]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Request more information" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark as resolved" })).toBeInTheDocument();
    // Không rò trường dành cho nhân viên khác.
    expect(screen.queryByText(/requesterId|assignedAgentId|reviewedByUserId/)).not.toBeInTheDocument();
    expect(store.claimCalls).toEqual([]);
  });
});

describe("Agent: ticket không đọc được", () => {
  it.each([
    ["203", "ticket của Agent khác"],
    ["104", "ticket PENDING_REVIEW"],
    ["999999", "ticket không tồn tại"],
  ])("%s (%s): cùng một thông điệp 'not found'", async (id) => {
    await open(id);
    expect(await screen.findByRole("heading", { name: "Ticket not found" })).toBeInTheDocument();
    expect(screen.getByText("This ticket does not exist or is not available to you.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Work queue" })).toBeInTheDocument();
  });

  it("mở từ My claims rồi ticket 404: nút quay về My claims", async () => {
    addAgentFixtures();
    store.claims.push({ id: "300", ticketId: "203", agentId: "12", status: "APPROVED", requestedAt: "2026-12-05T10:00:00.000Z", reviewedAt: "2026-12-05T11:00:00.000Z", decisionReason: null });
    signInAs("AGENT");
    const { router } = renderApp("/agent/claims");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("link", { name: "#203" }));
    expect(await screen.findByRole("heading", { name: "Ticket not found" })).toBeInTheDocument();
    expect(currentPath(router)).toBe("/agent/tickets/203");
    await user.click(screen.getByRole("link", { name: "Back to My claims" }));
    expect(await screen.findByRole("heading", { level: 1, name: "My claims" })).toBeInTheDocument();
  });

  it("lỗi 500: có Try again, không gọi nhầm là not found", async () => {
    server.use(http.get("*/api/v1/tickets/:id", () => HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 })));
    await open("201");
    expect(await screen.findByText(/couldn't be loaded/)).toBeInTheDocument();
    expect(screen.queryByText("Ticket not found")).not.toBeInTheDocument();
  });
});

describe("Agent: sidebar", () => {
  it("chi tiết ticket sáng mục danh sách đã mở nó", async () => {
    addAgentFixtures();
    signInAs("AGENT");
    renderApp("/agent/queue");
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole("link", { name: "Mine in progress" }))[0]!);
    const nav = await screen.findByRole("navigation", { name: "Agent navigation" });
    expect(within(nav).getByRole("link", { name: "Work queue" })).toHaveClass("bg-light-selected");
    expect(within(nav).getByRole("link", { name: "My claims" })).not.toHaveClass("bg-light-selected");
  });
});
