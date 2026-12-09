import express, { type Router } from "express";
import { z } from "zod";

import type { AuthConfig } from "../../config/auth-env.js";
import { type FindAccount, createAuthenticate, requireRole } from "../../shared/auth/authenticate.js";
import { emailSchema } from "../../shared/email.js";
import { parseId } from "../../shared/ids.js";
import { newPasswordSchema } from "../../shared/password-policy.js";
import { validateBody, validateParams, validateQuery } from "../../shared/validate.js";
import { PRIORITIES } from "../sla/sla-options.js";
import { DEFAULT_PAGE_SIZE, boundedText, checkPaging, queryNumber } from "../tickets/ticket.routes.js";
import { createAdminController } from "./admin.controller.js";
import type { AdminRepository } from "./admin.repository.js";
import { createAdminService } from "./admin.service.js";

const ROLES = ["CUSTOMER", "AGENT", "ADMIN"] as const;
const STATUSES = ["ACTIVE", "INACTIVE"] as const;

// Giới hạn kỹ thuật, KHÔNG phải trần nghiệp vụ: số phút gốc nhân 120% (mức +20%) vẫn vừa cột INT UNSIGNED của
// ticket. docs/04 mục 4.2 ghi trần nghiệp vụ "chờ duyệt riêng"; khi chốt, chỉ cần đổi hằng số này.
export const MAX_SLA_BASE_MINUTES = 3_579_139_412;
// Số ngày bảo hành tối đa (100 năm): đủ cho nghiệp vụ và an toàn khi cộng vào thời điểm bàn giao.
const MAX_WARRANTY_DAYS = 36_500;

const id = z.string().refine((value) => parseId(value) !== null, { error: "ID không hợp lệ." });
const page = { page: queryNumber.optional(), pageSize: queryNumber.optional() };
const paging = (value: { page?: number | undefined; pageSize?: number | undefined }) => ({
  page: value.page ?? 1,
  pageSize: value.pageSize ?? DEFAULT_PAGE_SIZE,
});

// UtcDateTime ISO 8601 có hậu tố Z, đổi sang Date. Năm giới hạn trong phạm vi DATETIME(3) của MySQL.
const utcDateTime = z.iso
  .datetime()
  .refine((value) => {
    const year = new Date(value).getUTCFullYear();
    return year >= 1970 && year <= 9999;
  }, { error: "Thời điểm ngoài phạm vi cho phép." })
  .transform((value) => new Date(value));

const atLeastOne = (value: object) => Object.keys(value).length > 0;
const atLeastOneMessage = { error: "Cần gửi ít nhất một trường." };

const userListQuery = z
  .strictObject({ ...page, role: z.enum(ROLES).optional(), status: z.enum(STATUSES).optional() })
  .superRefine(checkPaging)
  .transform((value) => ({
    ...paging(value),
    ...(value.role && { role: value.role }),
    ...(value.status && { status: value.status }),
  }));

const createUserBody = z.strictObject({
  fullName: boundedText(150),
  email: emailSchema,
  password: newPasswordSchema,
  role: z.enum(ROLES),
});

const updateUserBody = z
  .strictObject({ fullName: boundedText(150), role: z.enum(ROLES), status: z.enum(STATUSES) })
  .partial()
  .refine(atLeastOne, atLeastOneMessage);

const projectListQuery = z
  .strictObject({ ...page, customerId: id.optional() })
  .superRefine(checkPaging)
  .transform((value) => ({ ...paging(value), ...(value.customerId !== undefined && { customerId: value.customerId }) }));

const createProjectBody = z.strictObject({
  code: boundedText(64),
  name: boundedText(200),
  customerId: id,
  supportPolicyId: id,
  completedAt: utcDateTime.nullable().optional().transform((value) => value ?? null),
  handedOverAt: utcDateTime.nullable().optional().transform((value) => value ?? null),
});

const updateProjectBody = z
  .strictObject({
    name: boundedText(200),
    completedAt: utcDateTime.nullable(),
    handedOverAt: utcDateTime.nullable(),
    supportPolicyId: id,
  })
  .partial()
  .refine(atLeastOne, atLeastOneMessage);

const supportPolicyListQuery = z
  .strictObject({ ...page, status: z.enum(STATUSES).optional() })
  .superRefine(checkPaging)
  .transform((value) => ({ ...paging(value), ...(value.status && { status: value.status }) }));

const warrantyDays = z.number().int().min(1).max(MAX_WARRANTY_DAYS);

const createSupportPolicyBody = z.strictObject({
  name: boundedText(120),
  coverageScope: boundedText(4000),
  exclusions: boundedText(4000).nullable().optional().transform((value) => value ?? null),
  warrantyDurationDays: warrantyDays.nullable().optional().transform((value) => value ?? null),
});

const updateSupportPolicyBody = z
  .strictObject({
    name: boundedText(120),
    coverageScope: boundedText(4000),
    exclusions: boundedText(4000).nullable(),
    warrantyDurationDays: warrantyDays.nullable(),
    status: z.enum(STATUSES),
  })
  .partial()
  .refine(atLeastOne, atLeastOneMessage);

const slaPolicyListQuery = z
  .strictObject({ ...page, priority: z.enum(PRIORITIES).optional(), status: z.enum(STATUSES).optional() })
  .superRefine(checkPaging)
  .transform((value) => ({
    ...paging(value),
    ...(value.priority && { priority: value.priority }),
    ...(value.status && { status: value.status }),
  }));

const minutes = z.number().int().min(1).max(MAX_SLA_BASE_MINUTES);
const putSlaPolicyBody = z.strictObject({ firstResponseTargetMinutes: minutes, resolutionTargetMinutes: minutes });

const auditLogListQuery = z
  .strictObject({
    ...page,
    targetType: boundedText(80).optional(),
    targetId: boundedText(64).optional(),
    actorUserId: id.optional(),
  })
  .superRefine(checkPaging)
  .transform((value) => ({
    ...paging(value),
    ...(value.targetType !== undefined && { targetType: value.targetType }),
    ...(value.targetId !== undefined && { targetId: value.targetId }),
    ...(value.actorUserId !== undefined && { actorUserId: value.actorUserId }),
  }));

export interface AdminRouterDeps {
  config: AuthConfig;
  findAccount: FindAccount;
  repository: AdminRepository;
  now?: () => Date;
}

// Mount tại /api/v1/admin. Mọi endpoint chỉ dành cho Admin; Customer và Agent nhận 403 trước khi kiểm params, query, body.
export function createAdminRouter(deps: AdminRouterDeps): Router {
  const { config, findAccount, repository, now } = deps;
  const controller = createAdminController(createAdminService({ repository, ...(now && { now }) }));
  const authenticate = createAuthenticate({ config, findAccount, ...(now && { now }) });

  const router = express.Router();
  router.use(authenticate, requireRole("ADMIN"));

  router.get("/users", validateQuery(userListQuery), controller.listUsers);
  router.post("/users", validateBody(createUserBody), controller.createUser);
  router.patch(
    "/users/:userId",
    validateParams(z.strictObject({ userId: id })),
    validateBody(updateUserBody),
    controller.updateUser,
  );

  router.get("/projects", validateQuery(projectListQuery), controller.listProjects);
  router.post("/projects", validateBody(createProjectBody), controller.createProject);
  router.patch(
    "/projects/:projectId",
    validateParams(z.strictObject({ projectId: id })),
    validateBody(updateProjectBody),
    controller.updateProject,
  );

  router.get("/support-policies", validateQuery(supportPolicyListQuery), controller.listSupportPolicies);
  router.post("/support-policies", validateBody(createSupportPolicyBody), controller.createSupportPolicy);
  router.patch(
    "/support-policies/:policyId",
    validateParams(z.strictObject({ policyId: id })),
    validateBody(updateSupportPolicyBody),
    controller.updateSupportPolicy,
  );

  router.get("/sla-policies", validateQuery(slaPolicyListQuery), controller.listSlaPolicies);
  router.put(
    "/sla-policies/:priority/default",
    validateParams(z.strictObject({ priority: z.enum(PRIORITIES) })),
    validateBody(putSlaPolicyBody),
    controller.putDefaultSlaPolicy,
  );

  router.get("/audit-logs", validateQuery(auditLogListQuery), controller.listAuditLogs);
  return router;
}
