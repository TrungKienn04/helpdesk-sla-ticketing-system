import express, { type Express } from "express";

import { healthRouter } from "./modules/health/health.routes.js";
import { errorHandler, notFoundHandler } from "./shared/error-handler.js";
import { assignRequestId } from "./shared/request-id.js";

export function createApp(): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use(assignRequestId);
  app.use(express.json({ limit: "32kb" }));
  app.use("/api/v1", healthRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
