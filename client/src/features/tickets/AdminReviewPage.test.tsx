import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, delay, http } from "msw";
import { describe, expect, it } from "vitest";

import { errorBody } from "../../mocks/errors";
import { server } from "../../mocks/server";
import { slaState, store } from "../../mocks/tickets";
import { currentPath, renderApp, signInAs } from "../../test/utils";

type Body = { priority: string; slaDecision: string; adjustmentReason?: string };

function capture() {
  const calls: { path: string; body: Body | Record<string, unknown> }[] = [];
  server.use(
    http.post("*/api/v1/tickets/:id/:action", async ({ request, params }) => {
      calls.push({ path: String(params.action), body: (await request.clone().json()) as Body });
      return undefined;
    }),
  );
  return calls;
}

async function open(id = "104") {
  signInAs("ADMIN");
  const view = renderApp(`/admin/tickets/${id}`);
  const user = userEvent.setup();
  await screen.findByRole("heading", { level: 1 });
  return { ...view, user };
}

const accept = () => screen.getByRole("button", { name: /Accept ticket|Accepting/ });
const ready = async () => await waitFor(() => expect(accept()).toBeEnabled());

describe("Admin review: hiển thị", () => {
  it("hiện mô tả, người yêu cầu (chỉ màn nhân viên), dự án và bảng Proposed / On acceptance theo thời lượng", async () => {
    await open();
    await ready();
    expect(screen.getByText("Cannot export invoices")).toBeInTheDocument();
    expect(screen.getByText(/Requester #11/)).toBeInTheDocument();
    expect(screen.getByText("ERP rollout")).toBeInTheDocument();
    expect(screen.getByText("01/06/2026")).toBeInTheDocument();
    const table = screen.getByRole("table");
    expect(within(table).getAllByText("1 hr").length).toBe(2); // Proposed và On acceptance của First response
    expect(screen.getByTestId("apply-res")).toHaveTextContent("8 hr");
    expect(screen.getByRole("radio", { name: "Keep proposal" })).toBeChecked();
  });

  it("ticket không còn Pending review: chỉ đọc, không có nút Accept/Reject", async () => {
    await open("102");
    expect(await screen.findByText("Review decision")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Accept ticket/ })).not.toBeInTheDocument();
    expect(screen.getByText("User #13")).toBeInTheDocument();
    expect(screen.getAllByText("Accepted").length).toBeGreaterThan(0);
  });

  it("ticket Rejected: hiện lý do từ chối", async () => {
    await open("101");
    expect(await screen.findByText("Out of support scope.")).toBeInTheDocument();
    expect(screen.getByText("Reason for rejection")).toBeInTheDocument();
  });

  it("ticket không tồn tại: thông điệp không tìm thấy", async () => {
    signInAs("ADMIN");
    renderApp("/admin/tickets/999");
    expect(await screen.findByText("This ticket doesn't exist or you don't have access to it.")).toBeInTheDocument();
  });

  it("lỗi tải ticket: Try again", async () => {
    let fail = true;
    server.use(http.get("*/api/v1/tickets/104", () => (fail ? HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 }) : undefined)));
    signInAs("ADMIN");
    renderApp("/admin/tickets/104");
    expect(await screen.findByRole("alert")).toHaveTextContent("this ticket couldn't be loaded");
    fail = false;
    server.resetHandlers();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Ticket review" })).toBeInTheDocument();
  });
});

describe("Admin review: Accept", () => {
  it("giữ đề xuất: gửi PROPOSED, không có lý do; sau response hiện kết quả chỉ đọc và cập nhật danh sách", async () => {
    const calls = capture();
    const { user } = await open();
    await ready();
    await user.click(accept());
    expect(await screen.findByText("Ticket accepted. Both SLA clocks have started.")).toBeInTheDocument();
    expect(calls).toEqual([{ path: "accept", body: { priority: "HIGH", slaDecision: "PROPOSED" } }]);
    expect(screen.queryByRole("button", { name: /Accept ticket/ })).not.toBeInTheDocument();
    expect(screen.getByText("User #13")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveFocus();
    expect(store.tickets.find((t) => t.id === "104")!.intakeStatus).toBe("ACCEPTED");
  });

  it("đổi Priority: Keep proposal bị tắt kèm giải thích, bắt buộc lý do; thiếu lý do thì không gửi", async () => {
    const calls = capture();
    const { user } = await open();
    await ready();
    await user.selectOptions(screen.getByRole("combobox", { name: "Priority on acceptance" }), "Urgent");
    await waitFor(() => expect(screen.getByTestId("apply-fr")).toHaveTextContent("15 min"));
    expect(screen.getByRole("radio", { name: "Keep proposal" })).toBeDisabled();
    expect(screen.getByText("Keep proposal is unavailable when priority changes.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Use default SLA targets" })).toBeChecked();
    await user.click(accept());
    expect(await screen.findByText("Reason for adjustment is required when official values change.")).toBeInTheDocument();
    expect(screen.getByLabelText(/Reason for adjustment/)).toHaveFocus();
    expect(calls).toHaveLength(0);
    await user.type(screen.getByLabelText(/Reason for adjustment/), "  Production is down  ");
    await user.click(accept());
    await screen.findByText("Ticket accepted. Both SLA clocks have started.");
    expect(calls[0]).toEqual({ path: "accept", body: { priority: "URGENT", slaDecision: "DEFAULT", adjustmentReason: "Production is down" } });
    expect(screen.getByText("Production is down")).toBeInTheDocument();
  });

  it("đề xuất không còn nằm trong các mức của Priority: Keep tắt, dùng mặc định và cần lý do", async () => {
    const calls = capture();
    const { user } = await open("103"); // MEDIUM, First response 300 phút nằm ngoài 192–288
    await ready();
    expect(screen.getByRole("radio", { name: "Keep proposal" })).toBeDisabled();
    expect(screen.getByText(/proposed times are no longer valid choices/)).toBeInTheDocument();
    expect(screen.getByTestId("apply-fr")).toHaveTextContent("4 hr");
    await user.type(screen.getByLabelText(/Reason for adjustment/), "Proposal outside the allowed range");
    await user.click(accept());
    await screen.findByText("Ticket accepted. Both SLA clocks have started.");
    expect(calls[0]!.body).toEqual({ priority: "MEDIUM", slaDecision: "DEFAULT", adjustmentReason: "Proposal outside the allowed range" });
  });

  it("chọn 'Use default' khi default khác đề xuất: hiện lý do, gửi DEFAULT", async () => {
    slaState.defaults.HIGH = { fr: 90, res: 480 };
    const calls = capture();
    const { user } = await open();
    await ready();
    expect(screen.getByRole("radio", { name: "Keep proposal" })).toBeDisabled(); // 60 phút không còn thuộc 41 mức của default 90
    expect(screen.getByTestId("apply-fr")).toHaveTextContent("1 hr 30 min");
    await user.type(screen.getByLabelText(/Reason for adjustment/), "Policy changed");
    await user.click(accept());
    await screen.findByText("Ticket accepted. Both SLA clocks have started.");
    expect(calls[0]!.body).toMatchObject({ slaDecision: "DEFAULT", adjustmentReason: "Policy changed" });
  });

  it("thiếu SLA mặc định của Priority: chặn Accept, ticket vẫn Pending review", async () => {
    slaState.missing.add("HIGH");
    const calls = capture();
    await open();
    expect(await screen.findByText(/Cannot accept yet\./)).toBeInTheDocument();
    expect(accept()).toBeDisabled();
    expect(calls).toHaveLength(0);
  });

  it("chặn gửi lặp: bấm Accept nhiều lần chỉ gửi một request", async () => {
    let count = 0;
    server.use(
      http.post("*/api/v1/tickets/104/accept", async () => {
        count += 1;
        await delay(150);
        return undefined;
      }),
    );
    const { user } = await open();
    await ready();
    await user.click(accept());
    expect(screen.getByRole("button", { name: "Accepting…" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Accepting…" }));
    await screen.findByText("Ticket accepted. Both SLA clocks have started.");
    expect(count).toBe(1);
  });

  it("409 STATE_CONFLICT: thông báo đã được xét duyệt nơi khác, tải lại trạng thái mới, không tự gửi lại", async () => {
    const calls = capture();
    const { user } = await open();
    await ready();
    const target = store.tickets.find((t) => t.id === "104")!;
    Object.assign(target, { intakeStatus: "REJECTED", review: { ...target.review, rejectionReason: "Rejected elsewhere", reviewedByUserId: "13", reviewedAt: "2026-12-06T09:00:00.000Z" } });
    await user.click(accept());
    expect(await screen.findByText(/This ticket was reviewed elsewhere/)).toBeInTheDocument();
    expect(await screen.findByText("Rejected elsewhere")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Accept ticket/ })).not.toBeInTheDocument();
    expect(calls.filter((c) => c.path === "accept")).toHaveLength(1);
  });

  it("422 tại adjustmentReason: lỗi đúng ô, giữ nội dung đã nhập, tải lại ticket và lựa chọn", async () => {
    let optionCalls = 0;
    let ticketCalls = 0;
    server.use(
      http.get("*/api/v1/sla-options", () => ((optionCalls += 1), undefined)),
      http.get("*/api/v1/tickets/104", () => ((ticketCalls += 1), undefined)),
      http.post("*/api/v1/tickets/104/accept", () => HttpResponse.json(errorBody("VALIDATION_ERROR", "x", [{ field: "adjustmentReason", message: "Cần ghi lý do khi Priority hoặc mốc SLA chính thức khác đề xuất." }]), { status: 422 })),
    );
    const { user } = await open();
    await ready();
    await user.selectOptions(screen.getByRole("combobox", { name: "Priority on acceptance" }), "Low");
    await user.type(await screen.findByLabelText(/Reason for adjustment/), "Keep this text");
    const beforeOptions = optionCalls;
    const beforeTickets = ticketCalls;
    await user.click(accept());
    expect(await screen.findByText("Enter a reason when the Priority or SLA differs from the proposal.")).toBeInTheDocument();
    expect(screen.getByLabelText(/Reason for adjustment/)).toHaveValue("Keep this text");
    expect(screen.getByLabelText(/Reason for adjustment/)).toHaveFocus();
    await waitFor(() => expect(optionCalls).toBeGreaterThan(beforeOptions));
    await waitFor(() => expect(ticketCalls).toBeGreaterThan(beforeTickets));
  });

  it("lỗi 500 và mất kết nối: báo lỗi, ticket chưa đổi, có thể bấm lại", async () => {
    server.use(http.post("*/api/v1/tickets/104/accept", () => HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 })));
    const { user } = await open();
    await ready();
    await user.click(accept());
    expect(await screen.findByText(/The ticket was not accepted/)).toBeInTheDocument();
    expect(accept()).toBeEnabled();
    server.use(http.post("*/api/v1/tickets/104/accept", () => HttpResponse.error()));
    await user.click(accept());
    expect(await screen.findByText(/Can't reach the server\. The ticket was not accepted/)).toBeInTheDocument();
    expect(store.tickets.find((t) => t.id === "104")!.intakeStatus).toBe("PENDING_REVIEW");
  });

  it("phiên hết hiệu lực khi Accept (401): về Sign in với ?expired=1", async () => {
    server.use(http.post("*/api/v1/tickets/104/accept", () => HttpResponse.json(errorBody("INVALID_TOKEN", "x"), { status: 401 })));
    const { user, router } = await open();
    await ready();
    await user.click(accept());
    await waitFor(() => expect(currentPath(router)).toBe("/login?expired=1"));
  });
});

describe("Admin review: Reject", () => {
  async function openDialog() {
    const ctx = await open();
    await ready();
    await ctx.user.click(screen.getByRole("button", { name: "Reject ticket" }));
    const dialog = await screen.findByRole("dialog", { name: "Reject ticket" });
    return { ...ctx, dialog };
  }

  it("mở hộp thoại: focus vào ô lý do; Escape đóng và trả focus về nút Reject", async () => {
    const { user } = await openDialog();
    expect(screen.getByLabelText(/Reason for rejection/)).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject ticket" })).toHaveFocus();
  });

  it("Tab và Shift+Tab ở lại trong hộp thoại", async () => {
    const { user, dialog } = await openDialog();
    for (let i = 0; i < 6; i += 1) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    for (let i = 0; i < 6; i += 1) {
      await user.tab({ shift: true });
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
  });

  it("để trống hoặc quá 1.000 ký tự: lỗi tại ô, không gửi request", async () => {
    const calls = capture();
    const { user, dialog } = await openDialog();
    await user.click(within(dialog).getByRole("button", { name: "Reject ticket" }));
    expect(await screen.findByText("Reason for rejection is required.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Reason for rejection/), { target: { value: "x".repeat(1001) } });
    await user.click(within(dialog).getByRole("button", { name: "Reject ticket" }));
    expect(await screen.findByText("Reason for rejection must be 1000 characters or fewer.")).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it("gửi lý do: kết quả Rejected chỉ đọc với lý do, không SLA", async () => {
    const calls = capture();
    const { user, dialog } = await openDialog();
    await user.type(screen.getByLabelText(/Reason for rejection/), "  Out of warranty  ");
    await user.click(within(dialog).getByRole("button", { name: "Reject ticket" }));
    expect(await screen.findByText("Ticket rejected. No SLA was started.")).toBeInTheDocument();
    expect(calls).toEqual([{ path: "reject", body: { rejectionReason: "Out of warranty" } }]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Out of warranty")).toBeInTheDocument();
    expect(screen.getAllByText("Rejected").length).toBeGreaterThan(0);
  });

  it("lỗi 500: giữ hộp thoại và nội dung đã nhập; chặn gửi lặp khi đang chờ", async () => {
    let count = 0;
    server.use(
      http.post("*/api/v1/tickets/104/reject", async () => {
        count += 1;
        await delay(150);
        return HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 });
      }),
    );
    const { user, dialog } = await openDialog();
    await user.type(screen.getByLabelText(/Reason for rejection/), "Because");
    await user.click(within(dialog).getByRole("button", { name: "Reject ticket" }));
    expect(within(dialog).getByRole("button", { name: "Rejecting…" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument(); // đang gửi: không đóng
    expect(await within(dialog).findByText(/The ticket was not rejected/)).toBeInTheDocument();
    expect(count).toBe(1);
    expect(screen.getByLabelText(/Reason for rejection/)).toHaveValue("Because");
  });

  it("409: đóng hộp thoại, báo đã xét duyệt nơi khác và tải lại trạng thái", async () => {
    const { user, dialog } = await openDialog();
    const target = store.tickets.find((t) => t.id === "104")!;
    Object.assign(target, { intakeStatus: "ACCEPTED", processingStatus: "OPEN", priority: "HIGH", review: { ...target.review, confirmed: target.review.proposed, reviewedByUserId: "13", reviewedAt: "2026-12-06T09:00:00.000Z" } });
    await user.type(screen.getByLabelText(/Reason for rejection/), "Late");
    await user.click(within(dialog).getByRole("button", { name: "Reject ticket" }));
    expect(await screen.findByText(/This ticket was reviewed elsewhere/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: /Accept ticket/ })).not.toBeInTheDocument());
  });
});

describe("Admin review: quyền", () => {
  it.each([
    ["CUSTOMER", "/customer/requests"],
    ["AGENT", "/agent/queue"],
  ] as const)("%s không vào được màn xét duyệt", async (role, home) => {
    signInAs(role);
    const { router } = renderApp("/admin/tickets/104");
    await waitFor(() => expect(currentPath(router)).toBe(home));
  });

  it("từ danh sách, mở một ticket đi tới màn xét duyệt", async () => {
    signInAs("ADMIN");
    const { router } = renderApp("/admin/review");
    const user = userEvent.setup();
    await user.click(within(await screen.findByRole("table")).getByRole("link", { name: "Cannot export invoices" }));
    await waitFor(() => expect(currentPath(router)).toBe("/admin/tickets/104"));
    expect(await screen.findByRole("heading", { level: 1, name: "Ticket review" })).toBeInTheDocument();
  });
});

describe("Admin review: bố cục mobile (frame 13)", () => {
  const original = window.matchMedia;
  const mobile = () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes("max-width"),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
  };
  const restore = () => {
    window.matchMedia = original;
  };

  it("Proposed / To apply cạnh nhau, Confirmed priority, SLA targets dạng thẻ, không có bảng", async () => {
    mobile();
    try {
      await open();
      await ready();
      expect(screen.getByRole("heading", { level: 3, name: "Proposed" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 3, name: "To apply" })).toBeInTheDocument();
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Confirmed priority")).toHaveValue("HIGH");
      expect(screen.getByRole("group", { name: "SLA targets" })).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: "Keep proposal" })).toBeChecked();
      expect(screen.getByTestId("apply-fr")).toHaveTextContent("1 hr");
      expect(screen.getByTestId("apply-res")).toHaveTextContent("8 hr");
      // Nút nằm ngoài thẻ quyết định, mỗi nút một hàng.
      expect(screen.getByRole("button", { name: "Accept ticket" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Reject ticket" })).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it("header có mũi tên quay lại Pending review thay cho nút menu; Accept với đổi Priority vẫn bắt buộc lý do và gửi đúng body", async () => {
    mobile();
    try {
      const calls = capture();
      const { user } = await open();
      await ready();
      const back = screen.getByRole("link", { name: "Back to Pending review" });
      expect(back).toHaveAttribute("href", "/admin/review");
      await user.selectOptions(screen.getByLabelText("Confirmed priority"), "Low");
      expect(screen.getByRole("radio", { name: "Keep proposal" })).toBeDisabled();
      expect(screen.getByRole("radio", { name: "Use default SLA targets" })).toBeChecked();
      await user.click(accept());
      expect(await screen.findByText("Reason for adjustment is required when official values change.")).toBeInTheDocument();
      expect(calls).toHaveLength(0);
      await user.type(screen.getByLabelText(/Reason for adjustment/), "Customer impact is low");
      await user.click(accept());
      expect(await screen.findByText("Ticket accepted. Both SLA clocks have started.")).toBeInTheDocument();
      expect(calls).toEqual([{ path: "accept", body: { priority: "LOW", slaDecision: "DEFAULT", adjustmentReason: "Customer impact is low" } }]);
    } finally {
      restore();
    }
  });

  describe("Reason for adjustment (frame 13: luôn hiện)", () => {
    it("không đổi Priority/SLA: ô hiện, không bắt buộc, để trống và không gửi field; có chữ thì báo không gửi", async () => {
      mobile();
      try {
        const calls = capture();
        const { user } = await open();
        await ready();
        const field = screen.getByLabelText(/Reason for adjustment/);
        expect(field).not.toBeRequired();
        expect(field).not.toHaveAttribute("aria-required");
        expect(screen.queryByText("(Required)")).not.toBeInTheDocument();
        await user.type(field, "ghi chú");
        expect(await screen.findByText("Not sent: priority and SLA targets are unchanged.")).toBeInTheDocument();
        await user.click(accept());
        expect(await screen.findByText("Ticket accepted. Both SLA clocks have started.")).toBeInTheDocument();
        expect(calls).toEqual([{ path: "accept", body: { priority: "HIGH", slaDecision: "PROPOSED" } }]);
      } finally {
        restore();
      }
    });

    it("có điều chỉnh: đánh dấu (Required), aria-required, trống thì không gửi và focus vào ô", async () => {
      mobile();
      try {
        const calls = capture();
        const { user } = await open();
        await ready();
        await user.selectOptions(screen.getByLabelText("Confirmed priority"), "Low");
        expect(screen.getByText("(Required)")).toBeInTheDocument();
        const field = screen.getByLabelText(/Reason for adjustment/);
        expect(field).toHaveAttribute("aria-required", "true");
        await user.click(accept());
        expect(await screen.findByText("Reason for adjustment is required when official values change.")).toBeInTheDocument();
        expect(field).toHaveFocus();
        expect(calls).toHaveLength(0);
      } finally {
        restore();
      }
    });

    it("desktop (frame 12): ô chỉ hiện khi có điều chỉnh", async () => {
      const { user } = await open();
      await ready();
      expect(screen.queryByLabelText(/Reason for adjustment/)).not.toBeInTheDocument();
      await user.selectOptions(screen.getByLabelText("Priority on acceptance"), "Low");
      expect(await screen.findByLabelText(/Reason for adjustment/)).toBeInTheDocument();
    });
  });

  describe("Reject inline (frame 13)", () => {
    async function openInline() {
      mobile();
      const ctx = await open();
      await ready();
      await ctx.user.click(screen.getByRole("button", { name: "Reject ticket" }));
      const box = await screen.findByRole("form", { name: "Reject ticket" });
      return { ...ctx, box };
    }

    it("mở hộp inline (không phải modal): focus vào ô lý do có label, Accept vẫn hiện; Cancel trả focus về nút Reject", async () => {
      try {
        const { user, box } = await openInline();
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(within(box).getByLabelText("Reason for rejection (Required)")).toHaveFocus();
        expect(screen.getByRole("button", { name: "Accept ticket" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Reject ticket" })).toHaveAttribute("aria-expanded", "true");
        await user.click(within(box).getByRole("button", { name: "Cancel" }));
        expect(screen.queryByRole("form", { name: "Reject ticket" })).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Reject ticket" })).toHaveFocus();
      } finally {
        restore();
      }
    });

    it("Escape trong ô lý do đóng hộp và trả focus về nút Reject", async () => {
      try {
        const { user } = await openInline();
        await user.keyboard("{Escape}");
        expect(screen.queryByRole("form", { name: "Reject ticket" })).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Reject ticket" })).toHaveFocus();
      } finally {
        restore();
      }
    });

    it("lý do trống: lỗi role=alert gắn với ô, focus ở ô, không gửi; quá 1000 ký tự cũng không gửi", async () => {
      try {
        const calls = capture();
        const { user, box } = await openInline();
        await user.click(within(box).getByRole("button", { name: "Confirm reject" }));
        const field = within(box).getByLabelText("Reason for rejection (Required)");
        expect(await within(box).findByRole("alert")).toHaveTextContent("Reason for rejection is required.");
        expect(field).toHaveAttribute("aria-invalid", "true");
        expect(field).toHaveAttribute("aria-describedby", "reject-error");
        expect(field).toHaveFocus();
        fireEvent.change(field, { target: { value: "x".repeat(1001) } });
        await user.click(within(box).getByRole("button", { name: "Confirm reject" }));
        expect(await within(box).findByText("Reason for rejection must be 1000 characters or fewer.")).toBeInTheDocument();
        expect(calls).toHaveLength(0);
      } finally {
        restore();
      }
    });

    it("gửi bằng bàn phím (Enter ở nút Confirm): chỉ gửi một lần, kết quả Rejected, không SLA", async () => {
      try {
        const calls = capture();
        const { user, box } = await openInline();
        await user.type(within(box).getByLabelText("Reason for rejection (Required)"), "  Out of scope  ");
        within(box).getByRole("button", { name: "Confirm reject" }).focus();
        await user.keyboard("{Enter}");
        expect(await screen.findByText("Ticket rejected. No SLA was started.")).toBeInTheDocument();
        expect(calls).toEqual([{ path: "reject", body: { rejectionReason: "Out of scope" } }]);
      } finally {
        restore();
      }
    });

    it("lỗi 500: giữ nội dung đã nhập và hiện thông báo, ticket chưa bị từ chối", async () => {
      try {
        server.use(http.post("*/api/v1/tickets/104/reject", () => HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 })));
        const { user, box } = await openInline();
        await user.type(within(box).getByLabelText("Reason for rejection (Required)"), "Because");
        await user.click(within(box).getByRole("button", { name: "Confirm reject" }));
        expect(await within(box).findByText(/The ticket was not rejected/)).toBeInTheDocument();
        expect(within(box).getByLabelText("Reason for rejection (Required)")).toHaveValue("Because");
      } finally {
        restore();
      }
    });
  });
});
