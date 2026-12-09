import type { RequestHandler } from "express";

import { getAuth } from "../../shared/auth/authenticate.js";
import type { Priority } from "../sla/sla-options.js";
import type {
  AuditLogListQuery,
  PageQuery,
  ProjectChanges,
  ProjectListQuery,
  SlaPolicyListQuery,
  SupportPolicyChanges,
  SupportPolicyListQuery,
  UserChanges,
  UserListQuery,
} from "./admin.repository.js";
import type { AdminService } from "./admin.service.js";

// Trường trả ra theo docs/05 mục 10. Không bao giờ có passwordHash, authVersion hay before/after của audit.
const projectView = (record: Awaited<ReturnType<AdminService["createProject"]>>) => ({
  id: record.id,
  code: record.code,
  name: record.name,
  customerId: record.customerId,
  supportPolicyId: record.supportPolicyId,
  completedAt: record.completedAt?.toISOString() ?? null,
  handedOverAt: record.handedOverAt?.toISOString() ?? null,
});

const userView = (record: Awaited<ReturnType<AdminService["createUser"]>>) => ({
  id: record.id,
  fullName: record.fullName,
  email: record.email,
  role: record.role,
  status: record.status,
});

const supportPolicyView = (record: Awaited<ReturnType<AdminService["createSupportPolicy"]>>) => ({
  id: record.id,
  name: record.name,
  coverageScope: record.coverageScope,
  exclusions: record.exclusions,
  warrantyDurationDays: record.warrantyDurationDays,
  status: record.status,
});

const slaPolicyView = (record: Awaited<ReturnType<AdminService["listSlaPolicies"]>>["items"][number]) => ({
  id: record.id,
  priority: record.priority,
  firstResponseTargetMinutes: record.firstResponseTargetMinutes,
  resolutionTargetMinutes: record.resolutionTargetMinutes,
  status: record.status,
});

const auditView = (record: Awaited<ReturnType<AdminService["listAuditLogs"]>>["items"][number]) => ({
  id: record.id,
  actorUserId: record.actorUserId,
  action: record.action,
  targetType: record.targetType,
  targetId: record.targetId,
  createdAt: record.createdAt.toISOString(),
});

const pagination = (query: PageQuery, total: number) => ({ page: query.page, pageSize: query.pageSize, total });

export function createAdminController(service: AdminService) {
  const listUsers: RequestHandler = async (_req, res) => {
    const query = res.locals.query as UserListQuery;
    const { items, total } = await service.listUsers(query);
    res.status(200).json({ data: items.map(userView), pagination: pagination(query, total) });
  };
  const createUser: RequestHandler = async (req, res) => {
    const record = await service.createUser(getAuth(res), req.body as Parameters<AdminService["createUser"]>[1]);
    res.status(201).json({ data: userView(record) });
  };
  const updateUser: RequestHandler = async (req, res) => {
    const { userId } = res.locals.params as { userId: string };
    const record = await service.updateUser(getAuth(res), userId, req.body as UserChanges);
    res.status(200).json({ data: userView(record) });
  };

  const listProjects: RequestHandler = async (_req, res) => {
    const query = res.locals.query as ProjectListQuery;
    const { items, total } = await service.listProjects(query);
    res.status(200).json({ data: items.map(projectView), pagination: pagination(query, total) });
  };
  const createProject: RequestHandler = async (req, res) => {
    const record = await service.createProject(getAuth(res), req.body as Parameters<AdminService["createProject"]>[1]);
    res.status(201).json({ data: projectView(record) });
  };
  const updateProject: RequestHandler = async (req, res) => {
    const { projectId } = res.locals.params as { projectId: string };
    const record = await service.updateProject(getAuth(res), projectId, req.body as ProjectChanges);
    res.status(200).json({ data: projectView(record) });
  };

  const listSupportPolicies: RequestHandler = async (_req, res) => {
    const query = res.locals.query as SupportPolicyListQuery;
    const { items, total } = await service.listSupportPolicies(query);
    res.status(200).json({ data: items.map(supportPolicyView), pagination: pagination(query, total) });
  };
  const createSupportPolicy: RequestHandler = async (req, res) => {
    const record = await service.createSupportPolicy(
      getAuth(res),
      req.body as Parameters<AdminService["createSupportPolicy"]>[1],
    );
    res.status(201).json({ data: supportPolicyView(record) });
  };
  const updateSupportPolicy: RequestHandler = async (req, res) => {
    const { policyId } = res.locals.params as { policyId: string };
    const record = await service.updateSupportPolicy(getAuth(res), policyId, req.body as SupportPolicyChanges);
    res.status(200).json({ data: supportPolicyView(record) });
  };

  const listSlaPolicies: RequestHandler = async (_req, res) => {
    const query = res.locals.query as SlaPolicyListQuery;
    const { items, total } = await service.listSlaPolicies(query);
    res.status(200).json({ data: items.map(slaPolicyView), pagination: pagination(query, total) });
  };
  const putDefaultSlaPolicy: RequestHandler = async (req, res) => {
    const { priority } = res.locals.params as { priority: Priority };
    const { created, record } = await service.putDefaultSlaPolicy(
      getAuth(res),
      priority,
      req.body as Parameters<AdminService["putDefaultSlaPolicy"]>[2],
    );
    res.status(created ? 201 : 200).json({ data: slaPolicyView(record) });
  };

  const listAuditLogs: RequestHandler = async (_req, res) => {
    const query = res.locals.query as AuditLogListQuery;
    const { items, total } = await service.listAuditLogs(query);
    res.status(200).json({ data: items.map(auditView), pagination: pagination(query, total) });
  };

  return {
    listUsers,
    createUser,
    updateUser,
    listProjects,
    createProject,
    updateProject,
    listSupportPolicies,
    createSupportPolicy,
    updateSupportPolicy,
    listSlaPolicies,
    putDefaultSlaPolicy,
    listAuditLogs,
  };
}
