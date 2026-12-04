import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

// Server tự sinh request ID, không nhận giá trị từ client.
export const assignRequestId: RequestHandler = (_req, res, next) => {
  res.locals.requestId = randomUUID();
  next();
};
