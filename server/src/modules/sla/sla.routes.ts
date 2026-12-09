import express, { type Router } from "express";
import { z } from "zod";

import type { AuthConfig } from "../../config/auth-env.js";
import { type FindAccount, createAuthenticate, requireRole } from "../../shared/auth/authenticate.js";
import { validateQuery } from "../../shared/validate.js";
import { PRIORITIES } from "./sla-options.js";
import { createSlaController } from "./sla.controller.js";
import type { SlaRepository } from "./sla.repository.js";
import { createSlaService } from "./sla.service.js";

const optionsQuery = z.strictObject({ priority: z.enum(PRIORITIES) });

export interface SlaRouterDeps {
  config: AuthConfig;
  findAccount: FindAccount;
  repository: SlaRepository;
  now?: () => Date;
}

export function createSlaRouter(deps: SlaRouterDeps): Router {
  const { config, findAccount, repository, now } = deps;
  const controller = createSlaController(createSlaService(repository));
  const authenticate = createAuthenticate({ config, findAccount, ...(now && { now }) });

  const router = express.Router();
  // Thứ tự: xác thực → vai trò → validation query.
  router.get("/", authenticate, requireRole("CUSTOMER", "ADMIN"), validateQuery(optionsQuery), controller.getOptions);
  return router;
}
