import express, { type Router } from "express";
import { z } from "zod";

import type { AuthConfig } from "../../config/auth-env.js";
import { type FindAccount, createAuthenticate, getAuth, requireRole } from "../../shared/auth/authenticate.js";
import { validateQuery } from "../../shared/validate.js";
import type { ReportRepository, ReportScope } from "./report.repository.js";

export interface ReportRouterDeps {
  config: AuthConfig;
  findAccount: FindAccount;
  repository: ReportRepository;
  now?: () => Date;
}

// Phạm vi lấy từ danh tính đã xác thực, không nhận từ client: endpoint không có query nên strictObject từ chối mọi tham số.
export function createReportRouter(deps: ReportRouterDeps): Router {
  const { config, findAccount, repository, now } = deps;
  const authenticate = createAuthenticate({ config, findAccount, ...(now && { now }) });
  const noQuery = validateQuery(z.strictObject({}));

  const scopeOf = (res: express.Response): ReportScope => {
    const auth = getAuth(res);
    return auth.role === "ADMIN" ? { kind: "ALL" } : { kind: "AGENT", agentId: auth.userId };
  };

  const router = express.Router();
  router.use(authenticate, requireRole("ADMIN", "AGENT"));
  router.get("/tickets", noQuery, async (_req, res) => {
    res.status(200).json({ data: await repository.ticketReport(scopeOf(res)) });
  });
  router.get("/sla", noQuery, async (_req, res) => {
    res.status(200).json({ data: await repository.slaReport(scopeOf(res)) });
  });
  return router;
}
