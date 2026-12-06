import express, { type Router } from "express";
import { z } from "zod";

import type { AuthConfig } from "../../config/auth-env.js";
import { type FindAccount, createAuthenticate, requireRole } from "../../shared/auth/authenticate.js";
import { parseId } from "../../shared/ids.js";
import { validateBody, validateParams } from "../../shared/validate.js";
import { PRIORITIES } from "../sla/sla-options.js";
import { createTicketController } from "./ticket.controller.js";
import type { TicketRepository } from "./ticket.repository.js";
import { createTicketService } from "./ticket.service.js";

// Giới hạn theo docs/05 mục 1. Trim trước, đếm theo code point cho khớp độ dài cột MySQL.
const boundedText = (max: number) =>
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

const ticketParams = z.strictObject({
  ticketId: z.string().refine((value) => parseId(value) !== null, { error: "ID không hợp lệ." }),
});

export interface TicketRouterDeps {
  config: AuthConfig;
  findAccount: FindAccount;
  repository: TicketRepository;
  now?: () => Date;
}

export function createTicketRouter(deps: TicketRouterDeps): Router {
  const { config, findAccount, repository, now } = deps;
  const controller = createTicketController(createTicketService({ repository, ...(now && { now }) }));
  const authenticate = createAuthenticate({ config, findAccount, ...(now && { now }) });

  const router = express.Router();
  // Thứ tự: xác thực → vai trò → validation → service.
  router.post("/", authenticate, requireRole("CUSTOMER"), validateBody(createTicketBody), controller.create);
  // Agent qua cổng vai trò rồi nhận 404 ở service, vì phạm vi đọc của Agent thuộc nhóm xét duyệt, phân công.
  router.get(
    "/:ticketId",
    authenticate,
    requireRole("CUSTOMER", "AGENT", "ADMIN"),
    validateParams(ticketParams),
    controller.get,
  );
  return router;
}
