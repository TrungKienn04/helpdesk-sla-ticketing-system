import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { localizeFieldMessage } from "../../api/messages";
import { errorBody } from "../../mocks/errors";
import { server } from "../../mocks/server";
import { store } from "../../mocks/tickets";
import { currentPath, renderApp, signInAs } from "../../test/utils";

// Ký tự chỉ có trong tiếng Việt (có dấu). Dữ liệu seed trong vùng nội dung chính đều là ASCII nên UI cố định không được chứa các ký tự này (tên người dùng ở header là dữ liệu, không tính).
const VIETNAMESE = /[ăâđêôơưàáạảãằắặẳẵầấậẩẫèéẹẻẽềếệểễìíịỉĩòóọỏõồốộổỗờớợởỡùúụủũừứựửữỳýỵỷỹ]/i;

const VI_SUBJECT = "Không xuất được hóa đơn";
const VI_DESCRIPTION = "Bấm “Xuất file” thì báo lỗi.\nĐã thử lại nhiều lần mà không được.";

describe("Quy tắc ngôn ngữ: UI cố định tiếng Anh, nội dung người dùng giữ nguyên", () => {
  it("ánh xạ message backend đã biết sang tiếng Anh; message lạ dùng câu chung, không hiện tiếng Việt", () => {
    expect(localizeFieldMessage("Định dạng không hợp lệ.")).toBe("The format isn't valid.");
    expect(localizeFieldMessage("Mật khẩu hiện tại không đúng.")).toBe("Current password is incorrect.");
    expect(localizeFieldMessage("Một thông báo mới chưa có bản dịch.")).toBe("Check this value and try again.");
    expect(localizeFieldMessage("")).toBe("Check this value and try again.");
  });

  it("Submit: 422 với message lạ bằng tiếng Việt → câu chung tiếng Anh đúng trường, giữ nguyên chữ Việt đã nhập", async () => {
    server.use(
      http.post("*/api/v1/tickets", () =>
        HttpResponse.json(errorBody("VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ.", [{ field: "subject", message: "Tiêu đề chứa ký tự không cho phép." }]), { status: 422 }),
      ),
    );
    signInAs("CUSTOMER");
    renderApp("/customer/requests/new");
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Project code *"), "PRJ-OK");
    await user.type(screen.getByLabelText("Subject *"), VI_SUBJECT);
    await user.click(screen.getByLabelText("Description *"));
    await user.paste(VI_DESCRIPTION);
    await user.click(screen.getByRole("button", { name: /^Priority/ }));
    await user.click(screen.getByRole("radio", { name: "High" }));
    await screen.findByRole("slider", { name: "First response" });
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: /Submit request/ }));

    const subject = screen.getByLabelText("Subject *");
    const message = await screen.findByText("Check this value and try again.");
    expect(message).toBeInTheDocument();
    expect(subject).toHaveAttribute("aria-invalid", "true");
    expect(subject).toHaveFocus();
    // Không chữ Việt nào từ server lọt ra làm UI copy; nội dung người dùng đã nhập vẫn còn nguyên.
    expect(screen.queryByText(/Tiêu đề chứa/)).not.toBeInTheDocument();
    expect(subject).toHaveValue(VI_SUBJECT);
    expect(screen.getByLabelText("Description *")).toHaveValue(VI_DESCRIPTION);
  });

  it("Submit: chữ Việt người dùng nhập được gửi nguyên văn (chỉ trim đầu/cuối)", async () => {
    signInAs("CUSTOMER");
    const { router } = renderApp("/customer/requests/new");
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Project code *"), "PRJ-OK");
    await user.type(screen.getByLabelText("Subject *"), `  ${VI_SUBJECT}  `);
    await user.click(screen.getByLabelText("Description *"));
    await user.paste(VI_DESCRIPTION);
    await user.click(screen.getByRole("button", { name: /^Priority/ }));
    await user.click(screen.getByRole("radio", { name: "High" }));
    await screen.findByRole("slider", { name: "First response" });
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: /Submit request/ }));
    await waitFor(() => expect(currentPath(router)).toBe("/customer/requests/105"));
    expect(store.createCalls).toEqual([expect.objectContaining({ subject: VI_SUBJECT, description: VI_DESCRIPTION })]);
    // Trang chi tiết hiện đúng chữ Việt từ database, còn nhãn quanh nó là tiếng Anh.
    expect(await screen.findByRole("heading", { level: 1, name: VI_SUBJECT })).toBeInTheDocument();
    expect(screen.getByText(/Bấm “Xuất file” thì báo lỗi\./)).toBeInTheDocument();
  });

  it("Customer: subject, description, lý do từ chối và lý do điều chỉnh bằng tiếng Việt hiển thị nguyên văn; nhãn UI tiếng Anh", async () => {
    const rejected = store.tickets.find((t) => t.id === "101")!;
    Object.assign(rejected, { subject: VI_SUBJECT, description: VI_DESCRIPTION });
    rejected.review.rejectionReason = "Ngoài phạm vi hỗ trợ của hợp đồng.";
    signInAs("CUSTOMER");
    renderApp("/customer/requests/101");
    expect(await screen.findByRole("heading", { level: 1, name: VI_SUBJECT })).toBeInTheDocument();
    expect(screen.getByText(/Bấm “Xuất file” thì báo lỗi\./)).toBeInTheDocument();
    expect(screen.getByText("Ngoài phạm vi hỗ trợ của hợp đồng.")).toBeInTheDocument();
    expect(screen.getByText("Reason for rejection")).toBeInTheDocument();
  });

  it("Customer: lý do điều chỉnh tiếng Việt hiển thị nguyên văn", async () => {
    const accepted = store.tickets.find((t) => t.id === "102")!;
    accepted.review.confirmed = { priority: "URGENT", firstResponseTargetMinutes: 15, resolutionTargetMinutes: 240 };
    accepted.review.adjustmentReason = "Nâng mức ưu tiên vì lỗi ảnh hưởng toàn bộ khách hàng.";
    signInAs("CUSTOMER");
    renderApp("/customer/requests/102");
    expect(await screen.findByText("Nâng mức ưu tiên vì lỗi ảnh hưởng toàn bộ khách hàng.")).toBeInTheDocument();
  });

  it("Admin: lý do từ chối bằng tiếng Việt gửi nguyên văn; 422 lạ ở lý do → câu chung tiếng Anh tại ô", async () => {
    const calls: unknown[] = [];
    let first = true;
    server.use(
      http.post("*/api/v1/tickets/104/reject", async ({ request }) => {
        calls.push(await request.clone().json());
        if (first) {
          first = false;
          return HttpResponse.json(errorBody("VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ.", [{ field: "rejectionReason", message: "Lý do chứa nội dung không hợp lệ." }]), { status: 422 });
        }
        return undefined;
      }),
    );
    signInAs("ADMIN");
    renderApp("/admin/tickets/104");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1, name: "Ticket review" });
    await user.click(await screen.findByRole("button", { name: "Reject ticket" }));
    const dialog = await screen.findByRole("dialog");
    const reason = within(dialog).getByLabelText(/Reason for rejection/);
    await user.click(reason);
    await user.paste("Ngoài phạm vi bảo hành.");
    await user.click(within(dialog).getByRole("button", { name: "Reject ticket" }));
    expect(await within(dialog).findByText("Check this value and try again.")).toBeInTheDocument();
    expect(screen.queryByText(/Lý do chứa nội dung/)).not.toBeInTheDocument();
    expect(reason).toHaveValue("Ngoài phạm vi bảo hành.");
    await user.click(within(dialog).getByRole("button", { name: "Reject ticket" }));
    expect(await screen.findByText("Ticket rejected. No SLA was started.")).toBeInTheDocument();
    expect(calls).toEqual([{ rejectionReason: "Ngoài phạm vi bảo hành." }, { rejectionReason: "Ngoài phạm vi bảo hành." }]);
    expect(screen.getByText("Ngoài phạm vi bảo hành.")).toBeInTheDocument();
  });

  it("Admin: 422 khi Accept không có field nào → banner tiếng Anh chung, không hiện message tiếng Việt của server", async () => {
    server.use(http.post("*/api/v1/tickets/104/accept", () => HttpResponse.json(errorBody("VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ."), { status: 422 })));
    signInAs("ADMIN");
    renderApp("/admin/tickets/104");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1, name: "Ticket review" });
    const accept = await screen.findByRole("button", { name: /Accept ticket/ });
    await waitFor(() => expect(accept).toBeEnabled());
    await user.click(accept);
    expect(await screen.findByText("The decision couldn't be saved. Check the values and try again.")).toBeInTheDocument();
    expect(screen.queryByText(/Dữ liệu gửi lên/)).not.toBeInTheDocument();
  });

  it("UI cố định của Submit, danh sách Admin và màn xét duyệt không chứa chữ tiếng Việt", async () => {
    signInAs("CUSTOMER");
    const first = renderApp("/customer/requests/new");
    await screen.findByRole("heading", { level: 1 });
    expect((screen.getByRole("main").textContent ?? "").match(VIETNAMESE)?.[0]).toBeUndefined();
    first.unmount();

    signInAs("ADMIN");
    const second = renderApp("/admin/review");
    await screen.findAllByText("Cannot export invoices");
    expect((screen.getByRole("main").textContent ?? "").match(VIETNAMESE)?.[0]).toBeUndefined();
    second.unmount();

    renderApp("/admin/tickets/104");
    await screen.findByRole("heading", { level: 1, name: "Ticket review" });
    await waitFor(() => expect(screen.getByRole("button", { name: /Accept ticket/ })).toBeEnabled());
    expect((screen.getByRole("main").textContent ?? "").match(VIETNAMESE)?.[0]).toBeUndefined();
  });
});

describe("422 giới hạn độ dài của backend hiển thị tiếng Anh, đúng field, nêu giới hạn", () => {
  it("Submit: projectCode 64, subject 200, description 4000 mỗi ô đúng một thông báo của nó", async () => {
    const bounded = (max: number) => `Không được để trống và tối đa ${max} ký tự.`;
    server.use(
      http.post("*/api/v1/tickets", () =>
        HttpResponse.json(
          errorBody("VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ.", [
            { field: "projectCode", message: bounded(64) },
            { field: "subject", message: bounded(200) },
            { field: "description", message: bounded(4000) },
          ]),
          { status: 422 },
        ),
      ),
    );
    signInAs("CUSTOMER");
    renderApp("/customer/requests/new");
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Project code *"), "PRJ-OK");
    await user.type(screen.getByLabelText("Subject *"), "Tiêu đề");
    await user.type(screen.getByLabelText("Description *"), "Mô tả");
    await user.click(screen.getByRole("button", { name: /^Priority/ }));
    await user.click(screen.getByRole("radio", { name: "High" }));
    await screen.findByRole("slider", { name: "First response" });
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: /Submit request/ }));
    for (const [label, text] of [
      ["Project code *", "Required, up to 64 characters."],
      ["Subject *", "Required, up to 200 characters."],
      ["Description *", "Required, up to 4,000 characters."],
    ] as const) {
      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(screen.getByLabelText(label)).toHaveAttribute("aria-invalid", "true");
    }
    expect(screen.queryByText(/Không được để trống/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Subject *")).toHaveValue("Tiêu đề");
  });

  it("Admin Reject: rejectionReason 1000 hiện tiếng Anh tại ô lý do, giữ nội dung", async () => {
    server.use(
      http.post("*/api/v1/tickets/104/reject", () =>
        HttpResponse.json(errorBody("VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ.", [{ field: "rejectionReason", message: "Không được để trống và tối đa 1000 ký tự." }]), { status: 422 }),
      ),
    );
    signInAs("ADMIN");
    renderApp("/admin/tickets/104");
    const user = userEvent.setup();
    await screen.findByRole("heading", { level: 1, name: "Ticket review" });
    await user.click(await screen.findByRole("button", { name: "Reject ticket" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Reason for rejection/), "Lý do");
    await user.click(within(dialog).getByRole("button", { name: "Reject ticket" }));
    expect(await within(dialog).findByText("Required, up to 1,000 characters.")).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Reason for rejection/)).toHaveValue("Lý do");
  });
});

describe("Submit: biên độ dài phía client khớp backend (projectCode 64, subject 200, description 4000)", () => {
  it.each([
    ["Project code *", 64, "Project code must be 64 characters or fewer."],
    ["Subject *", 200, "Subject must be 200 characters or fewer."],
    ["Description *", 4000, "Description must be 4000 characters or fewer."],
  ])("%s: đúng giới hạn thì gửi được, vượt 1 ký tự thì báo lỗi tiếng Anh và không gửi", async (label, max, message) => {
    signInAs("CUSTOMER");
    renderApp("/customer/requests/new");
    const user = userEvent.setup();
    const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
    fill("Project code *", "PRJ-OK");
    fill("Subject *", "Tiêu đề");
    fill("Description *", "Mô tả");
    fill(label, "ế".repeat(max + 1)); // ký tự đa byte: đếm theo code point
    await user.click(screen.getByRole("button", { name: /^Priority/ }));
    await user.click(screen.getByRole("radio", { name: "High" }));
    await screen.findByRole("slider", { name: "First response" });
    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: /Submit request/ }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(store.createCalls).toHaveLength(0);
    fill(label, label === "Project code *" ? "P".repeat(max) : "ế".repeat(max));
    await user.click(screen.getByRole("button", { name: /Submit request/ }));
    await waitFor(() => expect(store.createCalls).toHaveLength(1));
  });
});
