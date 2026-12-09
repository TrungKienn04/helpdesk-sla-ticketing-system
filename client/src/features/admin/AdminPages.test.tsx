import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { adminStore } from "../../mocks/admin";
import { errorBody } from "../../mocks/errors";
import { server } from "../../mocks/server";
import { renderApp, signInAs } from "../../test/utils";

const type = async (user: ReturnType<typeof userEvent.setup>, label: string | RegExp, text: string) => {
  const field = screen.getByLabelText(label);
  await user.clear(field);
  await user.type(field, text);
};

describe("Admin: quyền", () => {
  it.each(["CUSTOMER", "AGENT"] as const)("%s không vào được màn quản trị và không gọi API admin", async (role) => {
    signInAs(role);
    renderApp("/admin/users");
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Users" })).not.toBeInTheDocument());
    expect(adminStore.calls).toEqual([]);
  });
});

describe("Admin: Users (GET/POST/PATCH /admin/users)", () => {
  it("liệt kê, lọc theo vai trò gửi đúng query", async () => {
    signInAs("ADMIN");
    renderApp("/admin/users");
    expect(await screen.findByText("Agent demo A")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText("Filter by role"), "AGENT");
    await waitFor(() => expect(screen.queryByText("Khách hàng demo A")).not.toBeInTheDocument());
    expect(adminStore.calls.some((call) => call.includes("role=AGENT"))).toBe(true);
  });

  it("tạo user: mật khẩu ngắn bị chặn ở client, hợp lệ thì POST và hiện thông báo", async () => {
    signInAs("ADMIN");
    renderApp("/admin/users");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Create user" }));
    await type(user, /Full name/, "Người dùng mới");
    await type(user, /Email/, "new@example.test");
    await type(user, /Password/, "short");
    await user.click(document.querySelector("button[form=user-form]") as HTMLElement);
    expect(await screen.findByText("Password must be 12 to 128 characters.")).toBeInTheDocument();
    expect(adminStore.calls).not.toContain("POST users");
    await type(user, /Password/, "a-long-password-1");
    await user.click(document.querySelector("button[form=user-form]") as HTMLElement);
    expect(await screen.findByText("Created user Người dùng mới.")).toBeInTheDocument();
    expect(adminStore.calls).toContain("POST users");
    expect(await screen.findByText("new@example.test")).toBeInTheDocument();
  });

  it("email trùng (409 DUPLICATE_VALUE) hiện lỗi trong hộp thoại và giữ nội dung form", async () => {
    signInAs("ADMIN");
    renderApp("/admin/users");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Create user" }));
    await type(user, /Full name/, "Trùng email");
    await type(user, /Email/, "agent@example.test");
    await type(user, /Password/, "a-long-password-1");
    await user.click(document.querySelector("button[form=user-form]") as HTMLElement);
    expect(await screen.findByText("A user with this email already exists.")).toBeInTheDocument();
    expect(screen.getByLabelText(/Full name/)).toHaveValue("Trùng email");
  });

  it("Deactivate gửi PATCH status=INACTIVE sau khi xác nhận", async () => {
    signInAs("ADMIN");
    renderApp("/admin/users");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Deactivate Agent demo A" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Deactivate" }));
    expect(await screen.findByText("Deactivated user Agent demo A.")).toBeInTheDocument();
    expect(adminStore.calls).toContain('PATCH users {"status":"INACTIVE"}');
  });

  it("lỗi tải có Try again; danh sách rỗng có thông báo riêng", async () => {
    signInAs("ADMIN");
    server.use(http.get("*/api/v1/admin/users", () => HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 }), { once: true }));
    renderApp("/admin/users");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Agent demo A")).toBeInTheDocument();
    adminStore.users = [];
    await user.selectOptions(screen.getByLabelText("Filter by role"), "ADMIN");
    expect(await screen.findByText("No users match the selected filters.")).toBeInTheDocument();
  });
});

describe("Admin: lỗi tải / đang tải / phân trang ở các màn còn lại", () => {
  it.each([
    ["/admin/projects", "*/api/v1/admin/projects"],
    ["/admin/support-policies", "*/api/v1/admin/support-policies"],
    ["/admin/sla-defaults", "*/api/v1/admin/sla-policies"],
    ["/admin/audit-log", "*/api/v1/admin/audit-logs"],
  ])("%s: 500 hiện Try again rồi tải lại được", async (route, pattern) => {
    signInAs("ADMIN");
    server.use(http.get(pattern, () => HttpResponse.json(errorBody("INTERNAL_ERROR", "x"), { status: 500 }), { once: true }));
    renderApp(route);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument());
  });

  it("Users: hơn 20 bản ghi thì có phân trang và gửi page=2", async () => {
    signInAs("ADMIN");
    const base = adminStore.users[0]!;
    adminStore.users = Array.from({ length: 25 }, (_, i) => ({ ...base, id: String(100 + i), email: `u${i}@example.test`, fullName: `User ${i}` }));
    renderApp("/admin/users");
    const user = userEvent.setup();
    await screen.findByText("u0@example.test");
    const next = screen.getByRole("button", { name: /next/i });
    await user.click(next);
    await waitFor(() => expect(adminStore.calls.some((call) => call.includes("page=2"))).toBe(true));
  });
});

describe("Admin: Projects, Support policies", () => {
  it("tạo project: ngày sai bị chặn, ngày DD/MM/YYYY gửi thành ISO UTC; tên Customer lấy từ /admin/users", async () => {
    signInAs("ADMIN");
    renderApp("/admin/projects");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Create project" }));
    await type(user, /Code/, "PRJ-X-1");
    await type(user, /^Name/, "Dự án X");
    await type(user, /Handover date/, "31/02/2026");
    await user.click(document.querySelector("button[form=project-form]") as HTMLElement);
    expect(await screen.findByText("Enter a valid date as DD/MM/YYYY.")).toBeInTheDocument();
    expect(adminStore.calls.some((call) => call.startsWith("POST projects"))).toBe(false);
    await type(user, /Handover date/, "05/11/2026");
    await user.click(document.querySelector("button[form=project-form]") as HTMLElement);
    expect(await screen.findByText("Created project PRJ-X-1.")).toBeInTheDocument();
    expect(adminStore.calls.find((call) => call.startsWith("POST projects"))).toContain('"handedOverAt":"2026-11-05T00:00:00.000Z"');
    expect(await screen.findByText("Khách hàng demo A")).toBeInTheDocument();
    expect(screen.getByText("05/11/2026")).toBeInTheDocument();
  });

  it("sửa support policy chỉ gửi trường đã đổi; tạo mới gửi đủ trường bắt buộc", async () => {
    signInAs("ADMIN");
    renderApp("/admin/support-policies");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit Standard support" }));
    await user.selectOptions(screen.getByLabelText("Status"), "INACTIVE");
    await user.click(document.querySelector("button[form=policy-form]") as HTMLElement);
    expect(await screen.findByText("Updated policy Standard support.")).toBeInTheDocument();
    expect(adminStore.calls).toContain('PATCH support-policies {"status":"INACTIVE"}');
    await user.click(screen.getByRole("button", { name: "Create policy" }));
    await user.click(document.querySelector("button[form=policy-form]") as HTMLElement);
    expect(await screen.findByText("Enter a name.")).toBeInTheDocument();
    await type(user, /^Name/, "Gói mới");
    await type(user, /Coverage scope/, "Sửa lỗi");
    await type(user, /Warranty duration/, "30");
    await user.click(document.querySelector("button[form=policy-form]") as HTMLElement);
    expect(await screen.findByText("Created policy Gói mới.")).toBeInTheDocument();
    expect(adminStore.calls.find((call) => call.startsWith("POST support-policies"))).toBe('POST support-policies {"name":"Gói mới","coverageScope":"Sửa lỗi","warrantyDurationDays":30}');
  });
});

describe("Admin: Default SLAs (GET /admin/sla-policies, PUT /:priority/default)", () => {
  it("Priority chưa có default: nút Set default SLA, PUT đúng Priority; Update tạo bản mới, bản cũ sang Inactive", async () => {
    signInAs("ADMIN");
    renderApp("/admin/sla-defaults");
    const user = userEvent.setup();
    expect(await screen.findByText(/Low has no default SLA yet/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Set default SLA" }));
    await type(user, /First response/, "0");
    await type(user, /^Resolution/, "600");
    await user.click(document.querySelector("button[form=sla-form]") as HTMLElement);
    expect(await screen.findByText(/Must be from 1|must be from 1/i)).toBeInTheDocument();
    await type(user, /First response/, "120");
    await user.click(document.querySelector("button[form=sla-form]") as HTMLElement);
    expect(await screen.findByText("Set default SLA pair for Low.")).toBeInTheDocument();
    expect(adminStore.calls).toContain('PUT sla LOW {"firstResponseTargetMinutes":120,"resolutionTargetMinutes":600}');
    expect(screen.queryByRole("button", { name: "Set default SLA" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Update High SLA" }));
    await type(user, /First response/, "45");
    await user.click(document.querySelector("button[form=sla-form]") as HTMLElement);
    expect(await screen.findByText(/Updated default SLA pair for High/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Inactive" }));
    expect(await screen.findByText("History of replaced default SLA pairs. Accepted tickets keep the targets they were accepted with.")).toBeInTheDocument();
    expect(await screen.findByText("60")).toBeInTheDocument();
  });
});

describe("Admin: Audit log (GET /admin/audit-logs)", () => {
  it("hiển thị bản ghi, lọc targetType, không gửi actor sai định dạng", async () => {
    signInAs("ADMIN");
    adminStore.audit = [{ id: "1", actorUserId: "13", action: "PROJECT_CREATED", targetType: "PROJECT", targetId: "5", createdAt: "2026-12-08T09:00:00.000Z" }, { id: "2", actorUserId: null, action: "USER_CREATED", targetType: "USER", targetId: "7", createdAt: "2026-12-08T08:00:00.000Z" }];
    renderApp("/admin/audit-log");
    const user = userEvent.setup();
    expect(await screen.findByText("PROJECT_CREATED")).toBeInTheDocument();
    expect(screen.getByText("User #13")).toBeInTheDocument();
    expect(screen.getByText("System")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Target type"), "USER");
    await waitFor(() => expect(screen.queryByText("PROJECT_CREATED")).not.toBeInTheDocument());
    expect(adminStore.calls.some((call) => call.includes("targetType=USER"))).toBe(true);
    const before = adminStore.calls.length;
    await user.type(screen.getByLabelText("Actor user ID"), "abc");
    expect(await screen.findByText("Enter a numeric user ID.")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(adminStore.calls.length).toBe(before);
  });
});
