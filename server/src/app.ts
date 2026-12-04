import express, { type Express } from "express";

import { healthRouter } from "./modules/health/health.routes.js";

export function createApp(): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use("/api/v1", healthRouter);

  return app;
}
