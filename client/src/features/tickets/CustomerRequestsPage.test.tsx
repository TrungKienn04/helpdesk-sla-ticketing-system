import { screen, waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { listTickets } from "../../api/endpoints/tickets";
import { errorBody } from "../../mocks/errors";
import { server } from "../../mocks/server";
import { renderApp, signInAs } from "../../test/utils";

describe("Customer: My requests (GET /tickets)", () => {
  it("hiện ticket của chính Customer, không gửi relation", async () => {
    const urls: string[] = [];
    server.events.on("request:start", ({ request }) => void urls.push(request.url));
    signInAs("CUSTOMER");
    renderApp("/customer/requests");
    expect(await screen.findByRole("link", { name: "Cannot export invoices" })).toHaveAttribute("href", "/customer/requests/104");
    const listCall = urls.find((url) => new URL(url).pathname.endsWith("/tickets"));
    expect(listCall).toBeDefined();
    expect(new URL(listCall!).searchParams.has("relation")).toBe(false);
    server.events.removeAllListeners();
  });

  it("danh sách rỗng, lỗi 500 có Try again", async () => {
    server.use(http.get("*/api/v1/tickets", () => HttpResponse.json({ data: [], pagination: { page: 1, pageSize: 20, total: 0 } })));
    signInAs("CUSTOMER");
    const first = renderApp("/customer/requests");
    expect(await screen.findByText(/haven.t submitted any requests/)).toBeInTheDocument();
    first.unmount();

    server.use(http.get("*/api/v1/tickets", () => HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 })));
    renderApp("/customer/requests");
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("relation gửi từ Customer bị mock/API từ chối 400", async () => {
    signInAs("CUSTOMER");
    await expect(listTickets({ page: 1, pageSize: 20, sort: "createdAt:desc", relation: "CANDIDATE" })).rejects.toMatchObject({ status: 400 });
    await waitFor(() => undefined);
  });
});
