import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { errorBody } from "../mocks/errors";
import { server } from "../mocks/server";
import { addAgentFixtures, store } from "../mocks/tickets";
import { session } from "../session/session";
import { currentPath, renderApp, signInAs } from "../test/utils";

// API được bảo vệ trả 401 INVALID_TOKEN ở các màn ticket mới: phiên phải bị kết thúc với lý do "expired",
// token và cache theo tài khoản bị xóa, người dùng về /login?expired=1 và thấy thông báo.
const expired = () => HttpResponse.json(errorBody("INVALID_TOKEN", "Token không hợp lệ."), { status: 401 });

async function expectExpired(router: Parameters<typeof currentPath>[0], queryClient: { getQueryCache: () => { getAll: () => unknown[] } }) {
  await waitFor(() => expect(currentPath(router)).toBe("/login?expired=1"));
  expect(session.getSnapshot()).toMatchObject({ status: "anonymous", reason: "expired", token: null, user: null });
  expect(sessionStorage.getItem("helpdesk_token_v1")).toBeNull();
  expect(await screen.findByText("Your session expired. Sign in again to continue.")).toBeInTheDocument();
  expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
}

describe("Phiên hết hạn ở các màn ticket", () => {
  it("GET chi tiết ticket (Admin) trả 401", async () => {
    server.use(http.get("*/api/v1/tickets/104", expired));
    signInAs("ADMIN");
    const { router, queryClient } = renderApp("/admin/tickets/104");
    await expectExpired(router, queryClient);
  });

  it("mutation đóng ticket (Admin) trả 401: không báo thành công, về login", async () => {
    addAgentFixtures();
    Object.assign(store.tickets.find((t) => t.id === "202")!, { processingStatus: "RESOLVED" });
    signInAs("ADMIN");
    const { router, queryClient } = renderApp("/admin/tickets/202");
    server.use(http.post("*/api/v1/tickets/202/close", expired));
    await userEvent.setup().click(await screen.findByRole("button", { name: "Close ticket" }));
    await expectExpired(router, queryClient);
    expect(screen.queryByText(/Ticket closed/)).not.toBeInTheDocument();
  });

  it("mutation start (Agent) trả 401", async () => {
    addAgentFixtures();
    Object.assign(store.tickets.find((t) => t.id === "202")!, { processingStatus: "OPEN" });
    signInAs("AGENT");
    const { router, queryClient } = renderApp("/agent/tickets/202");
    server.use(http.post("*/api/v1/tickets/202/start", expired));
    await userEvent.setup().click(await screen.findByRole("button", { name: "Start work" }));
    await expectExpired(router, queryClient);
    expect(screen.queryByText(/Work started/)).not.toBeInTheDocument();
  });

  it("GET messages (Customer) trả 401", async () => {
    addAgentFixtures();
    Object.assign(store.tickets.find((t) => t.id === "202")!, { processingStatus: "IN_PROGRESS", requesterId: "11" });
    server.use(http.get("*/api/v1/tickets/202/messages", expired));
    signInAs("CUSTOMER");
    const { router, queryClient } = renderApp("/customer/requests/202");
    await expectExpired(router, queryClient);
  });

  it("GET notifications (chuông) trả 401", async () => {
    server.use(http.get("*/api/v1/notifications", expired));
    signInAs("ADMIN");
    const { router, queryClient } = renderApp("/admin/tickets");
    await expectExpired(router, queryClient);
  });

  it("claim của Agent (My claims) trả 401", async () => {
    server.use(http.get("*/api/v1/me/claim-requests", expired));
    signInAs("AGENT");
    const { router, queryClient } = renderApp("/agent/claims");
    await expectExpired(router, queryClient);
  });
});
