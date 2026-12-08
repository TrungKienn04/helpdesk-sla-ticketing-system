import express, { type RequestHandler, type Router } from "express";
import { z } from "zod";

import type { AuthConfig } from "../../config/auth-env.js";
import { type FindAccount, createAuthenticate, getAuth, requireRole } from "../../shared/auth/authenticate.js";
import { parseId } from "../../shared/ids.js";
import { validateBody, validateParams, validateQuery } from "../../shared/validate.js";
import { PRIORITIES } from "../sla/sla-options.js";
import { TICKET_RELATIONS, type TicketRelation } from "./ticket-access.js";
import { createTicketController } from "./ticket.controller.js";
import type { IntakeStatus, ProcessingStatus } from "./ticket.mapper.js";
import {
  CLAIM_STATUSES,
  type ClaimListQuery,
  TICKET_SORTS,
  type TicketClaimListQuery,
  type TicketListQuery,
  type TicketRepository,
} from "./ticket.repository.js";
import { createTicketService } from "./ticket.service.js";

// Giới hạn theo docs/05 mục 1. Trim trước, đếm theo code point cho khớp độ dài cột MySQL.
export const boundedText = (max: number) =>
  z
    .string()
    .trim()
    .refine((value) => [...value].length >= 1 && [...value].length <= max, {
      error: `Không được để trống và tối đa ${max} ký tự.`,
    });

const minutes = z.number().int().positive();

const createTicketBody = z.strictObject({
  projectCode: boundedText(64),
  subject: boundedText(200),
  description: boundedText(4000),
  priority: z.enum(PRIORITIES),
  firstResponseTargetMinutes: minutes,
  resolutionTargetMinutes: minutes,
});

// Lý do được lưu và hiển thị cho Customer (docs/05 mục 11.3), nên không dùng cho ghi chú nội bộ.
const rejectTicketBody = z.strictObject({
  rejectionReason: boundedText(1000),
});

// docs/05 mục 1: lý do tối đa 4.000 ký tự. Lý do được lưu và hiển thị cho Customer trong thông báo.
const acceptTicketBody = z.strictObject({
  priority: z.enum(PRIORITIES),
  slaDecision: z.enum(["PROPOSED", "DEFAULT"]),
  adjustmentReason: boundedText(4000).optional(),
});

// docs/05 #15. Lý do tối đa 4.000 ký tự, chỉ lưu ở lịch sử phân công.
const assignTicketBody = z.strictObject({
  agentId: z.string().refine((value) => parseId(value) !== null, { error: "ID không hợp lệ." }),
  reason: boundedText(4000).optional(),
});

const claimRequestBody = z.strictObject({});

export const ticketParams = z.strictObject({
  ticketId: z.string().refine((value) => parseId(value) !== null, { error: "ID không hợp lệ." }),
});

const claimParams = z.strictObject({
  ticketId: z.string().refine((value) => parseId(value) !== null, { error: "ID không hợp lệ." }),
  claimId: z.string().refine((value) => parseId(value) !== null, { error: "ID không hợp lệ." }),
});

// docs/05 #13. Body trống: không gửi hoặc {}. Trường lạ trả 422 theo quy ước của validateBody.
const approveClaimBody = z.strictObject({});

// docs/05 #14. Lý do bắt buộc, trim trước khi kiểm, 1 đến 4000 code point. Thiếu hoặc rỗng trả 422.
const rejectClaimBody = z.strictObject({
  decisionReason: boundedText(4000),
});

// docs/05 #16, #18: body trống. Trường lạ trả 422 theo quy ước của validateBody.
export const emptyBody = z.strictObject({});

// docs/05 #17. Lời nhắn công khai bắt buộc, trim trước khi kiểm, 1 đến 4000 code point. Thiếu hoặc rỗng trả 422.
const waitForCustomerBody = z.strictObject({
  message: boundedText(4000),
});

// docs/05 #19. Tóm tắt công khai bắt buộc, trim trước khi kiểm, 1 đến 4000 code point. Thiếu hoặc rỗng trả 422.
const resolveTicketBody = z.strictObject({
  summary: boundedText(4000),
});

const INTAKE_STATUSES = ["PENDING_REVIEW", "ACCEPTED", "REJECTED"] as const satisfies readonly IntakeStatus[];
const PROCESSING_STATUSES = [
  "OPEN",
  "IN_PROGRESS",
  "WAITING_FOR_CUSTOMER",
  "RESOLVED",
  "CLOSED",
] as const satisfies readonly ProcessingStatus[];

export const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
// Giới hạn kỹ thuật, không phải trần nghiệp vụ: offset phải vừa số nguyên 32 bit có dấu để Prisma nhận
// làm skip. Giả định này chưa được kiểm trên MySQL thật.
const MAX_OFFSET = 2_147_483_647;

// Query string luôn là chuỗi. Chỉ nhận chữ số thập phân, không dùng coerce để "", "1e1", " 5" không lọt qua.
export const queryNumber = z
  .string()
  .regex(/^\d+$/)
  .transform((value) => Number(value));

const searchText = z
  .string()
  .refine((value) => [...value.trim()].length <= 200, { error: "Tối đa 200 ký tự." })
  .transform((value) => value.trim());

const listQueryShape = {
  page: queryNumber.optional(),
  pageSize: queryNumber.optional(),
  q: searchText.optional(),
  intakeStatus: z.enum(INTAKE_STATUSES).optional(),
  processingStatus: z.enum(PROCESSING_STATUSES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  sort: z.enum(TICKET_SORTS).optional(),
};

// Dạng chung của query đã parse, dùng cho cả hai schema bên dưới.
interface ParsedListQuery {
  page?: number | undefined;
  pageSize?: number | undefined;
  q?: string | undefined;
  intakeStatus?: IntakeStatus | undefined;
  processingStatus?: ProcessingStatus | undefined;
  priority?: (typeof PRIORITIES)[number] | undefined;
  sort?: (typeof TICKET_SORTS)[number] | undefined;
  relation?: TicketRelation | undefined;
}

export function checkPaging(value: ParsedListQuery, ctx: z.RefinementCtx): void {
  const page = value.page ?? 1;
  const pageSize = value.pageSize ?? DEFAULT_PAGE_SIZE;
  const pageOk = Number.isSafeInteger(page) && page >= 1;
  const pageSizeOk = Number.isSafeInteger(pageSize) && pageSize >= 1 && pageSize <= MAX_PAGE_SIZE;
  if (!pageOk) ctx.addIssue({ code: "custom", path: ["page"], message: "Phải là số nguyên từ 1." });
  if (!pageSizeOk) {
    ctx.addIssue({ code: "custom", path: ["pageSize"], message: `Phải là số nguyên từ 1 đến ${MAX_PAGE_SIZE}.` });
  }
  // Tích có thể vượt số nguyên an toàn khi page rất lớn; so sánh với MAX_OFFSET vẫn đúng vì số thực không tràn.
  if (pageOk && pageSizeOk && (page - 1) * pageSize > MAX_OFFSET) {
    ctx.addIssue({ code: "custom", path: ["page"], message: "Số trang vượt phạm vi cho phép." });
  }
}

const toListQuery = (value: ParsedListQuery): TicketListQuery => ({
  page: value.page ?? 1,
  pageSize: value.pageSize ?? DEFAULT_PAGE_SIZE,
  sort: value.sort ?? "createdAt:desc",
  ...(value.q && { q: value.q }),
  ...(value.intakeStatus && { intakeStatus: value.intakeStatus }),
  ...(value.processingStatus && { processingStatus: value.processingStatus }),
  ...(value.priority && { priority: value.priority }),
  ...(value.relation && { relation: value.relation }),
});

// Admin: không có `relation`, nên gửi `relation` bị từ chối như mọi tham số ngoài hợp đồng.
const adminListQuery = z.strictObject(listQueryShape).superRefine(checkPaging).transform(toListQuery);
// Agent: thêm `relation`. Không có `agentId`: danh tính Agent luôn lấy từ token, và strictObject từ chối tham số lạ.
const agentListQuery = z
  .strictObject({ ...listQueryShape, relation: z.enum(TICKET_RELATIONS).optional() })
  .superRefine(checkPaging)
  .transform(toListQuery);

// Chạy sau requireRole nên chỉ còn Admin hoặc Agent. Customer đã nhận 403 trước khi tới đây.
const validateAdminListQuery = validateQuery(adminListQuery);
const validateAgentListQuery = validateQuery(agentListQuery);
const validateListQuery: RequestHandler = (req, res, next) =>
  (getAuth(res).role === "AGENT" ? validateAgentListQuery : validateAdminListQuery)(req, res, next);

// docs/05 mục 11. Không có `agentId` và `sort`: danh tính luôn lấy từ token, thứ tự cố định. strictObject từ chối tham số lạ.
const myClaimsQuery = z
  .strictObject({
    page: queryNumber.optional(),
    pageSize: queryNumber.optional(),
    status: z.enum(CLAIM_STATUSES).optional(),
    ticketId: z
      .string()
      .refine((value) => parseId(value) !== null, { error: "ID không hợp lệ." })
      .optional(),
  })
  .superRefine(checkPaging)
  .transform(
    (value): ClaimListQuery => ({
      page: value.page ?? 1,
      pageSize: value.pageSize ?? DEFAULT_PAGE_SIZE,
      ...(value.status && { status: value.status }),
      ...(value.ticketId !== undefined && { ticketId: value.ticketId }),
    }),
  );

// docs/05 #12. Chỉ phân trang: không có `status`, `ticketId` hay `sort` (thứ tự cố định). strictObject từ chối tham số lạ.
export const paginationQuery = z
  .strictObject({ page: queryNumber.optional(), pageSize: queryNumber.optional() })
  .superRefine(checkPaging)
  .transform(
    (value): TicketClaimListQuery => ({
      page: value.page ?? 1,
      pageSize: value.pageSize ?? DEFAULT_PAGE_SIZE,
    }),
  );

export interface TicketRouterDeps {
  config: AuthConfig;
  findAccount: FindAccount;
  repository: TicketRepository;
  now?: () => Date;
}

export function createTicketRouter(deps: TicketRouterDeps): Router {
  const { config, findAccount, repository, now } = deps;
  const controller = createTicketController(createTicketService({ repository, ...(now && { now }) }), now);
  const authenticate = createAuthenticate({ config, findAccount, ...(now && { now }) });

  const router = express.Router();
  // Thứ tự: xác thực → vai trò → validation → service.
  router.post("/", authenticate, requireRole("CUSTOMER"), validateBody(createTicketBody), controller.create);
  // Customer (ticket của chính mình), Admin (hàng đợi xét duyệt) và Agent (ứng viên + ticket của mình). Phạm vi theo vai trò áp trong truy vấn.
  router.get("/", authenticate, requireRole("CUSTOMER", "ADMIN", "AGENT"), validateListQuery, controller.list);
  // Phạm vi đọc theo vai trò được áp trong service và truy vấn: ngoài phạm vi nhận 404.
  router.get(
    "/:ticketId",
    authenticate,
    requireRole("CUSTOMER", "AGENT", "ADMIN"),
    validateParams(ticketParams),
    controller.get,
  );
  router.post(
    "/:ticketId/reject",
    authenticate,
    requireRole("ADMIN"),
    validateParams(ticketParams),
    validateBody(rejectTicketBody),
    controller.reject,
  );
  router.post(
    "/:ticketId/accept",
    authenticate,
    requireRole("ADMIN"),
    validateParams(ticketParams),
    validateBody(acceptTicketBody),
    controller.accept,
  );
  router.post(
    "/:ticketId/assignment",
    authenticate,
    requireRole("ADMIN"),
    validateParams(ticketParams),
    validateBody(assignTicketBody),
    controller.assign,
  );
  // docs/05 #10. Body trống: không gửi hoặc {}. Trường lạ trả 422 theo quy ước của validateBody.
  router.post(
    "/:ticketId/claim-requests",
    authenticate,
    requireRole("AGENT"),
    validateParams(ticketParams),
    validateBody(claimRequestBody),
    controller.requestClaim,
  );
  // docs/05 #12. Thứ tự: xác thực → vai trò → params → query → service. Customer và Agent nhận 403 trước validation.
  router.get(
    "/:ticketId/claim-requests",
    authenticate,
    requireRole("ADMIN"),
    validateParams(ticketParams),
    validateQuery(paginationQuery),
    controller.listTicketClaims,
  );
  // docs/05 #13. Thứ tự: xác thực → vai trò → params → body → service. Claim thuộc đúng ticket được kiểm trong giao dịch.
  router.post(
    "/:ticketId/claim-requests/:claimId/approve",
    authenticate,
    requireRole("ADMIN"),
    validateParams(claimParams),
    validateBody(approveClaimBody),
    controller.approveClaim,
  );
  // docs/05 #14. Thứ tự: xác thực → vai trò → params → body → service. Claim thuộc đúng ticket được kiểm trong giao dịch.
  router.post(
    "/:ticketId/claim-requests/:claimId/reject",
    authenticate,
    requireRole("ADMIN"),
    validateParams(claimParams),
    validateBody(rejectClaimBody),
    controller.rejectClaim,
  );
  // docs/05 #20. Chỉ Admin. Thứ tự: xác thực → vai trò → params → body trống → service.
  router.post(
    "/:ticketId/close",
    authenticate,
    requireRole("ADMIN"),
    validateParams(ticketParams),
    validateBody(emptyBody),
    controller.close,
  );
  // docs/05 #16, #18, #19. Thứ tự: xác thực → vai trò → params → body → service. Quyền phụ trách kiểm trong giao dịch.
  router.post(
    "/:ticketId/start",
    authenticate,
    requireRole("AGENT"),
    validateParams(ticketParams),
    validateBody(emptyBody),
    controller.start,
  );
  router.post(
    "/:ticketId/wait-for-customer",
    authenticate,
    requireRole("AGENT"),
    validateParams(ticketParams),
    validateBody(waitForCustomerBody),
    controller.waitForCustomer,
  );
  router.post(
    "/:ticketId/resume",
    authenticate,
    requireRole("AGENT"),
    validateParams(ticketParams),
    validateBody(emptyBody),
    controller.resume,
  );
  router.post(
    "/:ticketId/resolve",
    authenticate,
    requireRole("AGENT"),
    validateParams(ticketParams),
    validateBody(resolveTicketBody),
    controller.resolve,
  );
  return router;
}

// Mount tại /api/v1/me. Thứ tự: xác thực → vai trò → validation query → service. Customer và Admin nhận 403 trước khi kiểm query.
export function createMeRouter(deps: TicketRouterDeps): Router {
  const { config, findAccount, repository, now } = deps;
  const controller = createTicketController(createTicketService({ repository, ...(now && { now }) }));
  const authenticate = createAuthenticate({ config, findAccount, ...(now && { now }) });

  const router = express.Router();
  // docs/05 #11. Chỉ đọc claim của chính Agent, không mở rộng quyền đọc ticket.
  router.get("/claim-requests", authenticate, requireRole("AGENT"), validateQuery(myClaimsQuery), controller.listMyClaims);
  return router;
}
