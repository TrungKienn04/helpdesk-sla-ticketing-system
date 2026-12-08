import express, { type Express, type RequestHandler } from "express";

import type { AuthConfig } from "./config/auth-env.js";
import { createAdminRouter } from "./modules/admin/admin.routes.js";
import type { AdminRepository } from "./modules/admin/admin.repository.js";
import { createAuthRouter } from "./modules/auth/auth.routes.js";
import type { AuthRepository } from "./modules/auth/auth.repository.js";
import { healthRouter } from "./modules/health/health.routes.js";
import type { SlaRepository } from "./modules/sla/sla.repository.js";
import { createSlaRouter } from "./modules/sla/sla.routes.js";
import type { TicketRepository } from "./modules/tickets/ticket.repository.js";
import { createConversationRouter } from "./modules/tickets/conversation.routes.js";
import { createNotificationRouter } from "./modules/tickets/notification.routes.js";
import type { ProjectRepository } from "./modules/projects/project.repository.js";
import { createProjectRouter } from "./modules/projects/project.routes.js";
import { createReportRouter } from "./modules/reports/report.routes.js";
import type { ReportRepository } from "./modules/reports/report.repository.js";
import { createMeRouter, createTicketRouter } from "./modules/tickets/ticket.routes.js";
import { errorHandler, notFoundHandler } from "./shared/error-handler.js";
import { assignRequestId } from "./shared/request-id.js";

export interface AppDeps {
  authConfig: AuthConfig;
  authRepository: AuthRepository;
  slaRepository: SlaRepository;
  ticketRepository: TicketRepository;
  // Tùy chọn để test cũ không phải khai báo. main.ts luôn truyền đủ.
  adminRepository?: AdminRepository;
  reportRepository?: ReportRepository;
  projectRepository?: ProjectRepository;
  now?: () => Date;
}

// Phản hồi liên quan tài khoản không được cache, kể cả lỗi (docs/05 mục 2).
const noStore: RequestHandler = (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
};

export function createApp(deps: AppDeps): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use(assignRequestId);
  app.use("/api/v1/auth", noStore);
  app.use(express.json({ limit: "32kb" }));
  app.use("/api/v1", healthRouter);
  app.use(
    "/api/v1/auth",
    createAuthRouter({
      config: deps.authConfig,
      repository: deps.authRepository,
      ...(deps.now && { now: deps.now }),
    }),
  );
  app.use(
    "/api/v1/sla-options",
    createSlaRouter({
      config: deps.authConfig,
      findAccount: deps.authRepository.findAccount,
      repository: deps.slaRepository,
      ...(deps.now && { now: deps.now }),
    }),
  );
  app.use(
    "/api/v1/tickets",
    createTicketRouter({
      config: deps.authConfig,
      findAccount: deps.authRepository.findAccount,
      repository: deps.ticketRepository,
      ...(deps.now && { now: deps.now }),
    }),
  );
  app.use(
    "/api/v1/tickets",
    createConversationRouter({
      config: deps.authConfig,
      findAccount: deps.authRepository.findAccount,
      repository: deps.ticketRepository,
      ...(deps.now && { now: deps.now }),
    }),
  );
  app.use(
    "/api/v1/notifications",
    createNotificationRouter({
      config: deps.authConfig,
      findAccount: deps.authRepository.findAccount,
      repository: deps.ticketRepository,
      ...(deps.now && { now: deps.now }),
    }),
  );
  app.use(
    "/api/v1/me",
    createMeRouter({
      config: deps.authConfig,
      findAccount: deps.authRepository.findAccount,
      repository: deps.ticketRepository,
      ...(deps.now && { now: deps.now }),
    }),
  );
  if (deps.adminRepository) {
    app.use(
      "/api/v1/admin",
      createAdminRouter({
        config: deps.authConfig,
        findAccount: deps.authRepository.findAccount,
        repository: deps.adminRepository,
        ...(deps.now && { now: deps.now }),
      }),
    );
  }
  if (deps.reportRepository) {
    app.use(
      "/api/v1/reports",
      createReportRouter({
        config: deps.authConfig,
        findAccount: deps.authRepository.findAccount,
        repository: deps.reportRepository,
        ...(deps.now && { now: deps.now }),
      }),
    );
  }
  if (deps.projectRepository) {
    app.use(
      "/api/v1/projects",
      createProjectRouter({
        config: deps.authConfig,
        findAccount: deps.authRepository.findAccount,
        repository: deps.projectRepository,
        ...(deps.now && { now: deps.now }),
      }),
    );
  }
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
