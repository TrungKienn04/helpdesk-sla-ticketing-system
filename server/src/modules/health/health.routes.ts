import express, { type Router } from "express";

export const healthRouter: Router = express.Router();

healthRouter.get("/health", (_req, res) => {
  res.status(200).json({ data: { status: "ok" } });
});
