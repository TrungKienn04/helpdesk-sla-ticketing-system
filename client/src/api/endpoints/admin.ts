import { request } from "../http";
import type { AccountStatus, AdminProject, AdminUser, AuditLog, PageQuery, Priority, Role, SlaPolicy, SupportPolicy } from "../types";

// Mọi endpoint /admin/* chỉ dành cho Admin (admin.routes.ts: requireRole("ADMIN")). Query chỉ gửi trường BE chấp nhận (strictObject).
type Signal = AbortSignal | undefined;
const seg = encodeURIComponent;

export const listUsers = (query: PageQuery & { role?: Role; status?: AccountStatus }, signal?: Signal) => request<AdminUser[]>("/admin/users", { query: { ...query }, signal });
export const createUser = (body: { fullName: string; email: string; password: string; role: Role }) => request<AdminUser>("/admin/users", { method: "POST", body });
export const updateUser = (id: string, body: { fullName?: string; role?: Role; status?: AccountStatus }) => request<AdminUser>(`/admin/users/${seg(id)}`, { method: "PATCH", body });

export const listProjects = (query: PageQuery & { customerId?: string }, signal?: Signal) => request<AdminProject[]>("/admin/projects", { query: { ...query }, signal });
export const createProject = (body: { code: string; name: string; customerId: string; supportPolicyId: string; handedOverAt?: string | null; completedAt?: string | null }) => request<AdminProject>("/admin/projects", { method: "POST", body });
export const updateProject = (id: string, body: { name?: string; supportPolicyId?: string; handedOverAt?: string | null; completedAt?: string | null }) => request<AdminProject>(`/admin/projects/${seg(id)}`, { method: "PATCH", body });

export const listSupportPolicies = (query: PageQuery & { status?: AccountStatus }, signal?: Signal) => request<SupportPolicy[]>("/admin/support-policies", { query: { ...query }, signal });
export const createSupportPolicy = (body: { name: string; coverageScope: string; exclusions?: string | null; warrantyDurationDays?: number | null }) => request<SupportPolicy>("/admin/support-policies", { method: "POST", body });
export const updateSupportPolicy = (id: string, body: { name?: string; coverageScope?: string; exclusions?: string | null; warrantyDurationDays?: number | null; status?: AccountStatus }) => request<SupportPolicy>(`/admin/support-policies/${seg(id)}`, { method: "PATCH", body });

export const listSlaPolicies = (query: PageQuery & { priority?: Priority; status?: AccountStatus }, signal?: Signal) => request<SlaPolicy[]>("/admin/sla-policies", { query: { ...query }, signal });
export const putDefaultSla = (priority: Priority, body: { firstResponseTargetMinutes: number; resolutionTargetMinutes: number }) => request<SlaPolicy>(`/admin/sla-policies/${seg(priority)}/default`, { method: "PUT", body });

export const listAuditLogs = (query: PageQuery & { targetType?: string; targetId?: string; actorUserId?: string }, signal?: Signal) => request<AuditLog[]>("/admin/audit-logs", { query: { ...query }, signal });
