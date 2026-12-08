import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, delay, http } from "msw";
import { describe, expect, it } from "vitest";

import { server } from "../../mocks/server";
import { slaState, store } from "../../mocks/tickets";
import { currentPath, renderApp, signInAs } from "../../test/utils";

type User = ReturnType<typeof userEvent.setup>;

async function openPicker(user: User) {
  await user.click(screen.getByRole("button", { name: /^Priority/ }));
  return screen.findByRole("dialog");
}

async function choose(user: User, priority: string) {
  await user.click(screen.getByRole("radio", { name: priority }));
  await screen.findByRole("slider", { name: "First response" });
}

async function applyPriority(user: User, priority = "High") {
  await openPicker(user);
  await choose(user, priority);
  await user.click(screen.getByRole("button", { name: "Apply" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
}

async function fillForm(user: User, over: { projectCode?: string; subject?: string; description?: string } = {}) {
  await user.type(screen.getByLabelText("Project code *"), over.projectCode ?? "PRJ-OK");
  await user.type(screen.getByLabelText("Subject *"), over.subject ?? "  Cannot export  ");
  await user.type(screen.getByLabelText("Description *"), over.description ?? "Steps to reproduce");
}

const submit = (user: User) => user.click(screen.getByRole("button", { name: /Submit request|Submitting/ }));

function setup() {
  signInAs("CUSTOMER");
  const view = renderApp("/customer/requests/new");
  return { user: userEvent.setup(), ...view };
}

describe("Submit a request: bộ chọn SLA 41 mức", () => {
  it("mỗi mốc có 41 mức −20…+20, bắt đầu ở Default (0%) khi chọn Priority", async () => {
    const { user } = setup();
    await openPicker(user);
    await choose(user, "High");
    for (const name of ["First response", "Resolution"]) {
      const slider = screen.getByRole("slider", { name });
      expect(slider).toHaveAttribute("min", "0");
      expect(slider).toHaveAttribute("max", "40");
      expect(slider).toHaveAttribute("step", "1");
      expect(slider).toHaveValue("20");
      expect(slider).toHaveAttribute("aria-valuetext", expect.stringContaining("Default (0%)"));
    }
    const fr = screen.getByRole("slider", { name: "First response" });
    fireEvent.change(fr, { target: { value: "0" } });
    expect(fr).toHaveAttribute("aria-valuetext", "−20%, 48 min");
    fireEvent.change(fr, { target: { value: "40" } });
    expect(fr).toHaveAttribute("aria-valuetext", "+20%, 1 hr 12 min");
  });

  it("kéo slider đổi giờ/phút ngay; nhiều mức cùng số phút (+11% và +12% đều 67 phút) vẫn chọn được riêng từng mức", async () => {
    const { user } = setup();
    await openPicker(user);
    await choose(user, "High");
    const group = screen.getByRole("group", { name: "First response" });
    const fr = screen.getByRole("slider", { name: "First response" });
    fireEvent.change(fr, { target: { value: "31" } }); // +11%
    expect(fr).toHaveAttribute("aria-valuetext", "+11%, 1 hr 7 min");
    fireEvent.change(fr, { target: { value: "32" } }); // +12%
    expect(fr).toHaveAttribute("aria-valuetext", "+12%, 1 hr 7 min");
    expect(within(group).getByLabelText("Hours")).toHaveValue("1");
    expect(within(group).getByLabelText("Minutes")).toHaveValue("7");
    fireEvent.change(fr, { target: { value: "33" } }); // +13%
    expect(within(group).getByLabelText("Minutes")).toHaveValue("8");
  });

  it("gõ số phút không khớp mức nào: lỗi tại trường kèm hai giá trị gần nhất và chặn Apply; gõ đúng thì Apply được", async () => {
    const { user } = setup();
    await openPicker(user);
    await choose(user, "High");
    const group = screen.getByRole("group", { name: "First response" });
    const hours = within(group).getByLabelText("Hours");
    const minutes = within(group).getByLabelText("Minutes");
    await user.clear(hours);
    await user.type(hours, "1");
    await user.clear(minutes);
    await user.type(minutes, "20");
    await user.tab();
    expect(await within(group).findByRole("alert")).toHaveTextContent("Closest valid times: 1 hr 12 min");
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
    await user.clear(minutes);
    await user.type(minutes, "12");
    await user.tab();
    expect(screen.getByRole("slider", { name: "First response" })).toHaveValue("40");
    expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();
  });

  it("Apply xác nhận cặp đã chọn và hiện tóm tắt theo đúng cặp đó", async () => {
    const { user } = setup();
    await openPicker(user);
    await choose(user, "High");
    fireEvent.change(screen.getByRole("slider", { name: "First response" }), { target: { value: "33" } });
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText(/First response 1 hr 8 min \(\+13%\) · Resolution 8 hr \(Default \(0%\)\)/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Priority/ })).toHaveFocus();
  });

  it("policy đổi khi popover đang mở: hiện bộ mới ở 0%, banner, giữ popover mở và không áp gì; Apply lần kế tiếp mới áp", async () => {
    const { user } = setup();
    await openPicker(user);
    await choose(user, "High");
    fireEvent.change(screen.getByRole("slider", { name: "First response" }), { target: { value: "33" } });
    slaState.defaults.HIGH.fr = 90; // policy đổi sau khi popover đã hiển thị bộ cũ
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText(/The SLA choices changed while this panel was open/)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    const group = screen.getByRole("group", { name: "First response" });
    expect(within(group).getByLabelText("Hours")).toHaveValue("1");
    expect(within(group).getByLabelText("Minutes")).toHaveValue("30");
    expect(screen.getByRole("slider", { name: "First response" })).toHaveValue("20");
    expect(screen.queryByText(/First response 1 hr 8 min/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText(/First response 1 hr 30 min \(Default \(0%\)\)/)).toBeInTheDocument();
  });

  describe("gõ giờ/phút: kiểm ở blur, Enter và Apply bằng cùng bộ đang hiển thị", () => {
    async function typeFr(user: User, hours: string, minutes: string) {
      const group = screen.getByRole("group", { name: "First response" });
      const h = within(group).getByLabelText("Hours");
      const m = within(group).getByLabelText("Minutes");
      await user.clear(h);
      await user.type(h, hours);
      await user.clear(m);
      await user.type(m, minutes);
      return { group, h, m };
    }

    async function expectNewSetAtDefault() {
      expect(await screen.findByText(/The SLA choices changed while this panel was open/)).toBeInTheDocument();
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      const group = screen.getByRole("group", { name: "First response" });
      expect(within(group).getByLabelText("Hours")).toHaveValue("1");
      expect(within(group).getByLabelText("Minutes")).toHaveValue("30");
      expect(screen.getByRole("slider", { name: "First response" })).toHaveValue("20");
    }

    it("blur: policy đã đổi thì bỏ số phút đã gõ, hiện bộ mới ở 0% và không chốt SLA", async () => {
      const { user } = setup();
      await openPicker(user);
      await choose(user, "High");
      await typeFr(user, "1", "12");
      slaState.defaults.HIGH.fr = 90;
      await user.tab();
      await expectNewSetAtDefault();
      expect(screen.queryByText(/First response 1 hr 12 min/)).not.toBeInTheDocument();
    });

    it("Enter: policy đã đổi thì cũng bỏ số phút đã gõ và hiện bộ mới ở 0%", async () => {
      const { user } = setup();
      await openPicker(user);
      await choose(user, "High");
      const { m } = await typeFr(user, "1", "12");
      slaState.defaults.HIGH.fr = 90;
      await user.type(m, "{Enter}");
      await expectNewSetAtDefault();
      expect(screen.getByRole("button", { name: /^Priority/ })).toHaveAttribute("aria-expanded", "true");
    });

    it("blur khi policy chưa đổi: đồng bộ slider và mức % theo số phút gõ", async () => {
      const { user } = setup();
      await openPicker(user);
      await choose(user, "High");
      await typeFr(user, "1", "12");
      await user.tab();
      await waitFor(() => expect(screen.getByRole("slider", { name: "First response" })).toHaveValue("40"));
      expect(screen.queryByText(/The SLA choices changed/)).not.toBeInTheDocument();
    });

    it("Apply với số phút gõ mà chưa blur: kiểm lại policy rồi áp đúng cặp đã gõ", async () => {
      const { user } = setup();
      await openPicker(user);
      await choose(user, "High");
      await typeFr(user, "1", "12");
      await user.click(screen.getByRole("button", { name: "Apply" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(screen.getByText(/First response 1 hr 12 min \(\+20%\)/)).toBeInTheDocument();
    });

    it("blur rồi click Apply khi policy chưa đổi: áp đúng cặp đang thấy, chỉ một lần", async () => {
      const { user } = setup();
      await openPicker(user);
      await choose(user, "High");
      await typeFr(user, "1", "8");
      await user.click(screen.getByRole("button", { name: "Apply" })); // blur ô phút rồi click trong cùng thao tác
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(screen.getByText(/First response 1 hr 8 min \(\+13%\)/)).toBeInTheDocument();
    });

    it("blur rồi click Apply khi policy đổi trước blur: bộ mới hiện ở 0% và Apply KHÔNG áp cặp nào", async () => {
      const { user } = setup();
      await openPicker(user);
      await choose(user, "High");
      await typeFr(user, "1", "12");
      slaState.defaults.HIGH.fr = 90;
      await user.click(screen.getByRole("button", { name: "Apply" }));
      await expectNewSetAtDefault();
      expect(screen.queryByText(/First response 1 hr/)).not.toBeInTheDocument();
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      // Xem lại rồi bấm Apply lần nữa mới chốt bộ mới.
      await user.click(screen.getByRole("button", { name: "Apply" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(screen.getByText(/First response 1 hr 30 min \(Default \(0%\)\)/)).toBeInTheDocument();
    });

    it("policy đổi giữa blur và Apply: Apply hiện bộ mới ở 0% và không áp cặp cũ", async () => {
      const { user } = setup();
      await openPicker(user);
      await choose(user, "High");
      await typeFr(user, "1", "12");
      await user.tab();
      await waitFor(() => expect(screen.getByRole("slider", { name: "First response" })).toHaveValue("40"));
      slaState.defaults.HIGH.fr = 90;
      await user.click(screen.getByRole("button", { name: "Apply" }));
      await expectNewSetAtDefault();
      expect(screen.queryByText(/First response 1 hr 12 min/)).not.toBeInTheDocument();
    });

    it("vẫn 41 mức sau khi bộ mới thay thế", async () => {
      const { user } = setup();
      await openPicker(user);
      await choose(user, "High");
      await typeFr(user, "1", "12");
      slaState.defaults.HIGH.fr = 90;
      await user.tab();
      await expectNewSetAtDefault();
      const slider = screen.getByRole("slider", { name: "First response" });
      expect(slider).toHaveAttribute("max", "40");
      expect(slider).toHaveAttribute("step", "1");
    });
  });

  it("tải lựa chọn lỗi: báo lỗi trong popover, có Try again và giữ các câu trả lời khác", async () => {
    let fail = true;
    server.use(
      http.get("*/api/v1/sla-options", () => (fail ? HttpResponse.json({ error: { code: "INTERNAL_ERROR", message: "x" } }, { status: 500 }) : undefined)),
    );
    const { user } = setup();
    await user.type(screen.getByLabelText("Subject *"), "Keep me");
    await openPicker(user);
    await user.click(screen.getByRole("radio", { name: "High" }));
    expect(await screen.findByText("Couldn't load SLA choices for this priority. Your other answers are kept.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
    fail = false;
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("slider", { name: "First response" })).toBeInTheDocument();
    expect(screen.getByLabelText("Subject *")).toHaveValue("Keep me");
  });

  it("Escape đóng popover, hủy bản nháp và trả focus về nút Priority", async () => {
    const { user } = setup();
    await openPicker(user);
    await choose(user, "Urgent");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Priority/ })).toHaveFocus();
    expect(screen.getByText("Select priority")).toBeInTheDocument();
  });
});

describe("Submit a request: gửi ticket", () => {
  it("gửi đúng 6 trường (phút nguyên, đã cắt khoảng trắng), 201 thì mở đúng ticket ở Pending review", async () => {
    const { user, router } = setup();
    await fillForm(user);
    await applyPriority(user, "High");
    await submit(user);
    await waitFor(() => expect(currentPath(router)).toBe("/customer/requests/105"));
    expect(store.createCalls).toEqual([
      { projectCode: "PRJ-OK", subject: "Cannot export", description: "Steps to reproduce", priority: "HIGH", firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480 },
    ]);
    expect(await screen.findByRole("heading", { level: 1, name: "Cannot export" })).toBeInTheDocument();
    expect(screen.getByText(/submitted and is now Pending review/)).toBeInTheDocument();
  });

  it("để trống: lỗi tại từng trường, focus trường đầu tiên và không gửi request", async () => {
    const { user } = setup();
    await submit(user);
    expect(await screen.findByText("Enter the project code.")).toBeInTheDocument();
    expect(screen.getByText("Enter a subject.")).toBeInTheDocument();
    expect(screen.getByText("Enter a description.")).toBeInTheDocument();
    expect(screen.getByText("Select a priority and apply it.")).toBeInTheDocument();
    expect(screen.getByLabelText("Project code *")).toHaveFocus();
    expect(store.createCalls).toHaveLength(0);
  });

  it("quá độ dài (tính theo ký tự): báo lỗi, không gửi", async () => {
    const { user } = setup();
    await fillForm(user, { subject: "a" });
    fireEvent.change(screen.getByLabelText("Subject *"), { target: { value: "x".repeat(201) } });
    await applyPriority(user);
    await submit(user);
    expect(await screen.findByText("Subject must be 200 characters or fewer.")).toBeInTheDocument();
    expect(store.createCalls).toHaveLength(0);
  });

  it("mã dự án sai (hoặc của Customer khác): cùng một lỗi tại ô, giữ toàn bộ dữ liệu", async () => {
    const { user } = setup();
    await fillForm(user, { projectCode: "PRJ-OTHER" });
    await applyPriority(user);
    await submit(user);
    expect(await screen.findByText("Invalid project code.")).toBeInTheDocument();
    expect(screen.getByLabelText("Project code *")).toHaveFocus();
    expect(screen.getByLabelText("Project code *")).toHaveValue("PRJ-OTHER");
    expect(screen.getByLabelText("Subject *")).toHaveValue("  Cannot export  ");
    expect(screen.getByLabelText("Description *")).toHaveValue("Steps to reproduce");
    expect(screen.getByText(/First response 1 hr \(Default/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit request" })).toBeEnabled();
  });

  it("dự án không đủ điều kiện hỗ trợ: lỗi riêng tại ô mã dự án", async () => {
    const { user } = setup();
    await fillForm(user, { projectCode: "PRJ-EXPIRED" });
    await applyPriority(user);
    await submit(user);
    expect(await screen.findByText("This project is not eligible for support right now.")).toBeInTheDocument();
  });

  it("SLA_OPTION_INVALID: giữ các trường khác, bỏ cặp đã áp, tải lại lựa chọn ở 0% và khóa Submit đến khi Apply lại", async () => {
    const { user, router } = setup();
    await fillForm(user);
    await applyPriority(user, "High");
    slaState.defaults.HIGH.fr = 90; // 60 phút không còn nằm trong 41 mức
    await submit(user);
    expect(await screen.findByText(/The SLA choices for this priority changed before your request was saved/)).toBeInTheDocument();
    expect(store.createCalls).toHaveLength(1);
    expect(screen.getByLabelText("Subject *")).toHaveValue("  Cannot export  ");
    expect(screen.getByLabelText("Description *")).toHaveValue("Steps to reproduce");
    expect(screen.getByText("Select priority")).toBeInTheDocument();
    // Submit khi đang khóa không tạo ticket.
    await submit(user);
    expect(await screen.findByText("Select a priority and apply it.")).toBeInTheDocument();
    expect(store.createCalls).toHaveLength(1);
    // Mở lại: bộ mới ở 0%, Apply lại rồi gửi được.
    await openPicker(user);
    const group = await screen.findByRole("group", { name: "First response" });
    expect(within(group).getByLabelText("Minutes")).toHaveValue("30");
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await submit(user);
    await waitFor(() => expect(currentPath(router)).toBe("/customer/requests/105"));
    expect(store.createCalls[1]).toMatchObject({ firstResponseTargetMinutes: 90 });
  });

  it("chặn gửi lặp: bấm nhiều lần khi request đang chạy chỉ tạo một ticket, nút bị khóa", async () => {
    server.use(http.post("*/api/v1/tickets", async ({ request }) => {
      store.createCalls.push(await request.json());
      await delay(150);
      return HttpResponse.json({ error: { code: "INTERNAL_ERROR", message: "x" } }, { status: 500 });
    }));
    const { user } = setup();
    await fillForm(user);
    await applyPriority(user);
    const button = screen.getByRole("button", { name: "Submit request" });
    await user.click(button);
    expect(screen.getByRole("button", { name: "Submitting…" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Submitting…" }));
    await screen.findByText(/Something went wrong on our side/);
    expect(store.createCalls).toHaveLength(1);
  });

  it("mất kết nối: báo lỗi, giữ dữ liệu, không tự gửi lại", async () => {
    let calls = 0;
    server.use(http.post("*/api/v1/tickets", () => ((calls += 1), HttpResponse.error())));
    const { user, router } = setup();
    await fillForm(user);
    await applyPriority(user);
    await submit(user);
    expect(await screen.findByText(/Can't reach the server\. Your request was not saved/)).toBeInTheDocument();
    expect(currentPath(router)).toBe("/customer/requests/new");
    expect(screen.getByLabelText("Description *")).toHaveValue("Steps to reproduce");
    expect(calls).toBe(1);
  });

  it("422 VALIDATION_ERROR theo details: lỗi đúng trường, giữ dữ liệu", async () => {
    server.use(
      http.post("*/api/v1/tickets", () =>
        HttpResponse.json({ error: { code: "VALIDATION_ERROR", message: "x", details: [{ field: "subject", message: "Độ dài hoặc giá trị ngoài giới hạn." }] } }, { status: 422 }),
      ),
    );
    const { user } = setup();
    await fillForm(user);
    await applyPriority(user);
    await submit(user);
    expect(await screen.findByText("The length or value is outside the allowed range.")).toBeInTheDocument();
    expect(screen.getByLabelText("Subject *")).toHaveFocus();
  });

  it("phiên hết hiệu lực khi gửi (401): về Sign in với ?expired=1", async () => {
    server.use(http.post("*/api/v1/tickets", () => HttpResponse.json({ error: { code: "INVALID_TOKEN", message: "x" } }, { status: 401 })));
    const { user, router } = setup();
    await fillForm(user);
    await applyPriority(user);
    await submit(user);
    await waitFor(() => expect(currentPath(router)).toBe("/login?expired=1"));
  });
});

describe("Submit a request: quyền theo vai trò", () => {
  it.each([
    ["AGENT", "/agent/queue"],
    ["ADMIN", "/admin"],
  ] as const)("%s không vào được màn của Customer", async (role, home) => {
    signInAs(role);
    const { router } = renderApp("/customer/requests/new");
    await waitFor(() => expect(currentPath(router)).toBe(home));
  });

  it("chưa đăng nhập: về Sign in", async () => {
    const { router } = renderApp("/customer/requests/new");
    await waitFor(() => expect(currentPath(router)).toMatch(/^\/login/));
  });
});
