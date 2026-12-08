import express, { type Router } from "express";
import { z } from "zod";

import type { AuthConfig } from "../../config/auth-env.js";
import { type FindAccount, createAuthenticate, requireRole } from "../../shared/auth/authenticate.js";
import { validateBody, validateParams, validateQuery } from "../../shared/validate.js";
import { createConversationController } from "./conversation.controller.js";
import { createConversationService } from "./conversation.service.js";
import { boundedText, paginationQuery, ticketParams } from "./ticket.routes.js";
import type { TicketRepository } from "./ticket.repository.js";

// docs/05 #22, #23: nội dung bắt buộc, tối đa 4.000 ký tự. Trim trước, đếm theo code point.
const messageBody = z.strictObject({ body: boundedText(4000) });

export interface ConversationRouterDeps {
  config: AuthConfig;
  findAccount: FindAccount;
  repository: TicketRepository;
  now?: () => Date;
}

// Mount tại /api/v1/tickets, cùng tiền tố với router ticket. Đường dẫn khác nhau nên không xung đột.
export function createConversationRouter(deps: ConversationRouterDeps): Router {
  const { config, findAccount, repository, now } = deps;
  const controller = createConversationController(createConversationService({ repository, ...(now && { now }) }));
  const authenticate = createAuthenticate({ config, findAccount, ...(now && { now }) });

  const router = express.Router();
  // Thứ tự: xác thực → vai trò → params → query/body → service. Phạm vi đọc và quyền ghi kiểm trong service.
  router.get(
    "/:ticketId/messages",
    authenticate,
    requireRole("CUSTOMER", "AGENT", "ADMIN"),
    validateParams(ticketParams),
    validateQuery(paginationQuery),
    controller.listMessages,
  );
  router.post(
    "/:ticketId/messages",
    authenticate,
    requireRole("CUSTOMER", "AGENT", "ADMIN"),
    validateParams(ticketParams),
    validateBody(messageBody),
    controller.addMessage,
  );
  // Customer nhận 403 trước khi kiểm params và body.
  router.post(
    "/:ticketId/internal-notes",
    authenticate,
    requireRole("AGENT", "ADMIN"),
    validateParams(ticketParams),
    validateBody(messageBody),
    controller.addInternalNote,
  );
  router.get(
    "/:ticketId/events",
    authenticate,
    requireRole("CUSTOMER", "AGENT", "ADMIN"),
    validateParams(ticketParams),
    validateQuery(paginationQuery),
    controller.listEvents,
  );
  return router;
}
