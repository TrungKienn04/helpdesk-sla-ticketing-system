import { HttpResponse, http } from "msw";

import type { AdminProject, AdminUser, AuditLog, Priority, SlaPolicy, SupportPolicy } from "../api/types";
import { errorBody } from "./errors";
import { USERS, userForToken } from "./fixtures";

// Mô phỏng GET/POST/PATCH/PUT /admin/* theo admin.routes.ts và admin.controller.ts (BE SHA 1936715). Chỉ cho test Node, không phải backend.
const API = "*/api/v1";
const NOW = "2026-12-08T09:00:00.000Z";

const seedUsers = (): AdminUser[] => Object.values(USERS).map((user) => ({ ...user, status: "ACTIVE" as const }));
const seedPolicies = (): SupportPolicy[] => [{ id: "1", name: "Standard support", coverageScope: "Bug fixes within scope", exclusions: null, warrantyDurationDays: 90, status: "ACTIVE" }];
const seedSla = (): SlaPolicy[] => [
  { id: "1", priority: "URGENT", firstResponseTargetMinutes: 30, resolutionTargetMinutes: 240, status: "ACTIVE" },
  { id: "2", priority: "HIGH", firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480, status: "ACTIVE" },
  { id: "3", priority: "MEDIUM", firstResponseTargetMinutes: 240, resolutionTargetMinutes: 1440, status: "ACTIVE" },
];

export const adminStore = {
  users: seedUsers(),
  projects: [] as AdminProject[],
  policies: seedPolicies(),
  sla: seedSla(),
  audit: [] as AuditLog[],
  calls: [] as string[],
  nextId: 100,
};

export function resetAdminMocks(): void {
  adminStore.users = seedUsers();
  adminStore.projects = [];
  adminStore.policies = seedPolicies();
  adminStore.sla = seedSla();
  adminStore.audit = [];
  adminStore.calls = [];
  adminStore.nextId = 100;
}

const unauthorized = () => HttpResponse.json(errorBody("INVALID_TOKEN", "Token không hợp lệ."), { status: 401 });
const forbidden = () => HttpResponse.json(errorBody("FORBIDDEN", "Bạn không có quyền thực hiện thao tác này."), { status: 403 });
const invalid = (field: string, message = "Giá trị không hợp lệ.") => HttpResponse.json(errorBody("VALIDATION_ERROR", "Dữ liệu gửi lên không hợp lệ.", [{ field, message }]), { status: 422 });
const notFound = () => HttpResponse.json(errorBody("NOT_FOUND", "Không tìm thấy."), { status: 404 });

function admin(request: Request): { user: AdminUser } | { error: Response } {
  const user = userForToken(request.headers.get("Authorization"));
  if (!user) return { error: unauthorized() };
  if (user.role !== "ADMIN") return { error: forbidden() };
  return { user: { ...user, status: "ACTIVE" } };
}

function paged<T>(url: string, rows: T[]) {
  const search = new URL(url).searchParams;
  const page = Number(search.get("page") ?? 1);
  const pageSize = Number(search.get("pageSize") ?? 20);
  return HttpResponse.json({ data: rows.slice((page - 1) * pageSize, page * pageSize), pagination: { page, pageSize, total: rows.length } });
}
const param = (url: string, name: string) => new URL(url).searchParams.get(name);
const audit = (actor: string, action: string, targetType: string, targetId: string) => adminStore.audit.unshift({ id: String(adminStore.nextId++), actorUserId: actor, action, targetType, targetId, createdAt: NOW });

export const adminHandlers = [
  http.get(`${API}/admin/users`, ({ request }) => {
    const auth = admin(request);
    if ("error" in auth) return auth.error;
    adminStore.calls.push(`GET users ${new URL(request.url).search}`);
    const role = param(request.url, "role");
    const status = param(request.url, "status");
    return paged(request.url, adminStore.users.filter((u) => (!role || u.role === role) && (!status || u.status === status)));
  }),
  http.post(`${API}/admin/users`, async ({ request }) => {
    const auth = admin(request);
    if ("error" in auth) return auth.error;
    const body = (await request.json()) as Partial<AdminUser> & { password?: string };
    adminStore.calls.push("POST users");
    if (Array.from(body.password ?? "").length < 12) return invalid("password", "Độ dài hoặc giá trị ngoài giới hạn.");
    if (adminStore.users.some((u) => u.email === body.email)) return HttpResponse.json(errorBody("DUPLICATE_VALUE", "Email đã được sử dụng."), { status: 409 });
    const user: AdminUser = { id: String(adminStore.nextId++), fullName: body.fullName!, email: body.email!, role: body.role!, status: "ACTIVE" };
    adminStore.users.push(user);
    audit(auth.user.id, "USER_CREATED", "USER", user.id);
    return HttpResponse.json({ data: user }, { status: 201 });
  }),
  http.patch(`${API}/admin/users/:id`, async ({ request, params }) => {
    const auth = admin(request);
    if ("error" in auth) return auth.error;
    const body = (await request.json()) as Partial<AdminUser>;
    adminStore.calls.push(`PATCH users ${JSON.stringify(body)}`);
    const user = adminStore.users.find((u) => u.id === params.id);
    if (!user) return notFound();
    if (user.id === auth.user.id && (body.role || body.status)) return HttpResponse.json(errorBody("STATE_CONFLICT", "Không thể tự đổi vai trò hoặc trạng thái của chính mình."), { status: 409 });
    Object.assign(user, body);
    return HttpResponse.json({ data: user });
  }),

  http.get(`${API}/admin/projects`, ({ request }) => {
    const auth = admin(request);
    if ("error" in auth) return auth.error;
    const customerId = param(request.url, "customerId");
    return paged(request.url, adminStore.projects.filter((p) => !customerId || p.customerId === customerId));
  }),
  http.post(`${API}/admin/projects`, async ({ request }) => {
    const auth = admin(request);
    if ("error" in auth) return auth.error;
    const body = (await request.json()) as Partial<AdminProject>;
    adminStore.calls.push(`POST projects ${JSON.stringify(body)}`);
    if (adminStore.projects.some((p) => p.code === body.code)) return HttpResponse.json(errorBody("DUPLICATE_VALUE", "Mã dự án đã tồn tại."), { status: 409 });
    const project: AdminProject = { id: String(adminStore.nextId++), code: body.code!, name: body.name!, customerId: body.customerId!, supportPolicyId: body.supportPolicyId!, completedAt: body.completedAt ?? null, handedOverAt: body.handedOverAt ?? null };
    adminStore.projects.push(project);
    audit(auth.user.id, "PROJECT_CREATED", "PROJECT", project.id);
    return HttpResponse.json({ data: project }, { status: 201 });
  }),
  http.patch(`${API}/admin/projects/:id`, async ({ request, params }) => {
    const auth = admin(request);
    if ("error" in auth) return auth.error;
    const body = (await request.json()) as Partial<AdminProject>;
    adminStore.calls.push(`PATCH projects ${JSON.stringify(body)}`);
    const project = adminStore.projects.find((p) => p.id === params.id);
    if (!project) return notFound();
    Object.assign(project, body);
    return HttpResponse.json({ data: project });
  }),

  http.get(`${API}/admin/support-policies`, ({ request }) => {
    const auth = admin(request);
    if ("error" in auth) return auth.error;
    const status = param(request.url, "status");
    return paged(request.url, adminStore.policies.filter((p) => !status || p.status === status));
  }),
  http.post(`${API}/admin/support-policies`, async ({ request }) => {
    const auth = admin(request);
    if ("error" in auth) return auth.error;
    const body = (await request.json()) as Partial<SupportPolicy>;
    adminStore.calls.push(`POST support-policies ${JSON.stringify(body)}`);
    const policy: SupportPolicy = { id: String(adminStore.nextId++), name: body.name!, coverageScope: body.coverageScope!, exclusions: body.exclusions ?? null, warrantyDurationDays: body.warrantyDurationDays ?? null, status: "ACTIVE" };
    adminStore.policies.push(policy);
    audit(auth.user.id, "SUPPORT_POLICY_CREATED", "SUPPORT_POLICY", policy.id);
    return HttpResponse.json({ data: policy }, { status: 201 });
  }),
  http.patch(`${API}/admin/support-policies/:id`, async ({ request, params }) => {
    const auth = admin(request);
    if ("error" in auth) return auth.error;
    const body = (await request.json()) as Partial<SupportPolicy>;
    adminStore.calls.push(`PATCH support-policies ${JSON.stringify(body)}`);
    const policy = adminStore.policies.find((p) => p.id === params.id);
    if (!policy) return notFound();
    Object.assign(policy, body);
    return HttpResponse.json({ data: policy });
  }),

  http.get(`${API}/admin/sla-policies`, ({ request }) => {
    const auth = admin(request);
    if ("error" in auth) return auth.error;
    const status = param(request.url, "status") ?? "ACTIVE";
    return paged(request.url, adminStore.sla.filter((s) => s.status === status));
  }),
  http.put(`${API}/admin/sla-policies/:priority/default`, async ({ request, params }) => {
    const auth = admin(request);
    if ("error" in auth) return auth.error;
    const body = (await request.json()) as { firstResponseTargetMinutes: number; resolutionTargetMinutes: number };
    adminStore.calls.push(`PUT sla ${String(params.priority)} ${JSON.stringify(body)}`);
    const current = adminStore.sla.find((s) => s.priority === params.priority && s.status === "ACTIVE");
    if (current) current.status = "INACTIVE";
    const record: SlaPolicy = { id: String(adminStore.nextId++), priority: params.priority as Priority, ...body, status: "ACTIVE" };
    adminStore.sla.push(record);
    audit(auth.user.id, current ? "SLA_POLICY_REPLACED" : "SLA_POLICY_CREATED", "SLA_POLICY", record.id);
    return HttpResponse.json({ data: record }, { status: current ? 200 : 201 });
  }),

  http.get(`${API}/admin/audit-logs`, ({ request }) => {
    const auth = admin(request);
    if ("error" in auth) return auth.error;
    adminStore.calls.push(`GET audit ${new URL(request.url).search}`);
    const type = param(request.url, "targetType");
    const targetId = param(request.url, "targetId");
    const actor = param(request.url, "actorUserId");
    return paged(request.url, adminStore.audit.filter((a) => (!type || a.targetType === type) && (!targetId || a.targetId === targetId) && (!actor || a.actorUserId === actor)));
  }),
];
